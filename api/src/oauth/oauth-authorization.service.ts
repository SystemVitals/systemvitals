import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { hashToken } from '../tokens/token.util';
import { ClientMetadataResolver, isAllowedRedirect } from './client-metadata';
import {
  OAUTH_SCOPE,
  OAUTH_TTL,
  readOAuthSettings,
  type OAuthSettings,
} from './oauth-config';
import { OAuthClientError, OAuthRedirectError } from './oauth-errors';
import { newOAuthSecret, newRequestId } from './oauth-secrets';
import type { OAuthAuthorizationRequestModel } from './models/oauth.models';

export const AUTHORIZATION_REQUEST_EXPIRED = 'Authorization request expired';

/** Requests expired longer than this are pruned, a batch per `start`. */
const PRUNE_AFTER_EXPIRY_MS = 86_400_000;
const PRUNE_BATCH_SIZE = 500;

/** Bounds what a client can make us store and echo back. */
const MAX_STATE_LENGTH = 4096;

/** S256 challenge: BASE64URL(SHA-256(verifier)), 32 bytes without padding. */
const S256_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

// ---------------------------------------------------------------------------
// Browser binding cookie
// ---------------------------------------------------------------------------

const BINDING_COOKIE_PREFIX = 'sv_oauth_';

/** One cookie per request, so parallel flows in one browser don't collide. */
export function bindingCookieName(requestId: string): string {
  return `${BINDING_COOKIE_PREFIX}${requestId}`;
}

export interface BindingCookieOptions {
  httpOnly: true;
  secure: boolean;
  sameSite: 'lax';
  path: '/';
  maxAge: number;
}

/**
 * Host-only (no Domain) on the API host. Secure everywhere except a plain
 * http loopback issuer, where browsers would drop a Secure cookie.
 */
export function bindingCookieOptions(issuer: string): BindingCookieOptions {
  let insecureLoopback = false;
  try {
    const url = new URL(issuer);
    insecureLoopback =
      url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
  } catch {
    insecureLoopback = false;
  }
  return {
    httpOnly: true,
    secure: !insecureLoopback,
    sameSite: 'lax',
    path: '/',
    maxAge: OAUTH_TTL.requestSeconds,
  };
}

// ---------------------------------------------------------------------------
// Authorization responses (RFC 6749 §4.1.2, RFC 9207 `iss`)
// ---------------------------------------------------------------------------

/**
 * Appends response parameters to a validated redirect_uri, keeping its own
 * query byte for byte. Validated redirect URIs never carry a fragment.
 */
function authorizationResponseUrl(
  redirectUri: string,
  params: Record<string, string | undefined>,
): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined) query.append(name, value);
  }
  const separator = !redirectUri.includes('?')
    ? '?'
    : redirectUri.endsWith('?') || redirectUri.endsWith('&')
      ? ''
      : '&';
  return `${redirectUri}${separator}${query.toString()}`;
}

/** Where an authorize-time error goes once the client is trusted. */
export function authorizationErrorUrl(
  error: OAuthRedirectError,
  issuer: string,
): string {
  return authorizationResponseUrl(error.redirectUri, {
    error: error.error,
    error_description: error.description,
    state: error.state,
    iss: issuer,
  });
}

// ---------------------------------------------------------------------------
// Parameter parsing
// ---------------------------------------------------------------------------

type AuthorizeQuery = Record<string, string | undefined>;

/**
 * A single query parameter. Fastify turns a repeated parameter into an
 * array, which RFC 6749 §3.1 forbids; `onRepeated` builds the error.
 */
function singleParam(
  query: AuthorizeQuery,
  name: string,
  onRepeated: () => Error,
): string | undefined {
  const value: unknown = query[name];
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') throw onRepeated();
  return value;
}

/** `health:read` alone (possibly repeated), or absent; anything else is null. */
function grantedScope(requested: string | undefined): string | null {
  const scopes = (requested ?? '').split(' ').filter(Boolean);
  return scopes.every((scope) => scope === OAUTH_SCOPE) ? OAUTH_SCOPE : null;
}

/**
 * RFC 8707: clients may send the MCP URL, its origin, or either with a
 * trailing slash. Every accepted form is stored as the canonical URL.
 * Absent means the canonical URL; anything else is null.
 */
export function canonicalResource(
  requested: string | undefined,
  canonical: string,
): string | null {
  if (requested === undefined) return canonical;
  if (requested.includes('?') || requested.includes('#')) return null;
  let candidate: URL;
  let expected: URL;
  try {
    candidate = new URL(requested);
    expected = new URL(canonical);
  } catch {
    return null;
  }
  if (
    candidate.username !== '' ||
    candidate.password !== '' ||
    candidate.origin !== expected.origin
  ) {
    return null;
  }
  const path = (url: URL) => url.pathname.replace(/\/+$/, '');
  const requestedPath = path(candidate);
  return requestedPath === '' || requestedPath === path(expected)
    ? canonical
    : null;
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export interface AuthorizationStart {
  consentUrl: string;
  requestId: string;
  /** Plaintext for the binding cookie; only its hash is stored. */
  bindingSecret: string;
}

interface DecidedRequest {
  redirectUri: string;
  state: string;
}

function expired(): BadRequestException {
  return new BadRequestException(AUTHORIZATION_REQUEST_EXPIRED);
}

/**
 * `GET /oauth/authorize` and the consent decision. A pending request is
 * bound to the browser that opened it: approving needs the user's session
 * and that browser's binding cookie.
 */
@Injectable()
export class OAuthAuthorizationService {
  private readonly logger = new Logger(OAuthAuthorizationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly clients: ClientMetadataResolver,
  ) {}

  /**
   * Validates an authorization request and stores it pending consent.
   * Throws OAuthClientError when the client or redirect_uri cannot be
   * trusted (answer with a page, never a redirect) and OAuthRedirectError
   * for any later problem.
   */
  async start(query: AuthorizeQuery): Promise<AuthorizationStart> {
    const settings = readOAuthSettings(this.config);
    if (!settings) throw new NotFoundException();

    const untrusted = () => new OAuthClientError('invalid_request');
    const clientId = singleParam(query, 'client_id', untrusted);
    const redirectUri = singleParam(query, 'redirect_uri', untrusted);
    if (clientId === undefined) throw new OAuthClientError('invalid_client_id');
    const client = await this.clients.resolve(clientId);
    if (redirectUri === undefined || !isAllowedRedirect(client, redirectUri)) {
      throw new OAuthClientError('invalid_redirect_uri');
    }

    // From here on the client is trusted, so errors go back to it.
    const rawState = query.state;
    const state =
      typeof rawState === 'string' && rawState !== '' ? rawState : undefined;
    const reject = (error: string, description: string) =>
      new OAuthRedirectError({ redirectUri, error, description, state });
    const param = (name: string) =>
      singleParam(query, name, () =>
        reject('invalid_request', `Repeated ${name} parameter`),
      );

    const responseType = param('response_type');
    if (responseType === undefined) {
      throw reject('invalid_request', 'response_type is required');
    }
    if (responseType !== 'code') {
      throw reject(
        'unsupported_response_type',
        'Only response_type=code is supported',
      );
    }
    const requiredState = param('state');
    if (requiredState === undefined) {
      throw reject('invalid_request', 'state is required');
    }
    if (requiredState.length > MAX_STATE_LENGTH) {
      throw reject('invalid_request', 'state is too long');
    }
    const codeChallenge = param('code_challenge');
    if (codeChallenge === undefined) {
      throw reject('invalid_request', 'code_challenge is required');
    }
    if (param('code_challenge_method') !== 'S256') {
      throw reject('invalid_request', 'code_challenge_method must be S256');
    }
    if (!S256_CHALLENGE.test(codeChallenge)) {
      throw reject('invalid_request', 'code_challenge is malformed');
    }
    const scope = grantedScope(param('scope'));
    if (scope === null) {
      throw reject('invalid_scope', `Only ${OAUTH_SCOPE} is supported`);
    }
    const resource = canonicalResource(param('resource'), settings.resource);
    if (resource === null) {
      throw reject('invalid_target', 'Unknown resource');
    }

    const now = Date.now();
    const id = newRequestId();
    const binding = newOAuthSecret('binding');
    await this.prisma.oAuthAuthorizationRequest.create({
      data: {
        id,
        bindingHash: binding.hash,
        clientId: client.clientId,
        clientName: client.clientName,
        clientHost: client.clientHost,
        redirectUri,
        state: requiredState,
        codeChallenge,
        scope,
        resource,
        expiresAt: new Date(now + OAUTH_TTL.requestSeconds * 1000),
      },
    });
    await this.pruneExpired(now);

    return {
      consentUrl: `${settings.appUrl}/oauth/consent?request=${encodeURIComponent(id)}`,
      requestId: id,
      bindingSecret: binding.plaintext,
    };
  }

  /** The consent screen's view of a pending request bound to this browser. */
  async describe(
    userId: string,
    requestId: string,
    bindingSecret: string | undefined,
  ): Promise<OAuthAuthorizationRequestModel> {
    this.requireSettings();
    const request = await this.prisma.oAuthAuthorizationRequest.findFirst({
      where: pendingRequest(requestId, bindingSecret, new Date()),
      select: {
        id: true,
        clientName: true,
        clientHost: true,
        scope: true,
        expiresAt: true,
      },
    });
    if (!request) throw expired();
    return {
      id: request.id,
      clientName: request.clientName,
      clientHost: request.clientHost,
      scope: request.scope,
      expiresAt: request.expiresAt,
    };
  }

  /**
   * Binds the request to the user and mints a single-use code (stored
   * hashed). Returns `redirect_uri?code=…&state=…&iss=…`.
   */
  async approve(
    userId: string,
    requestId: string,
    bindingSecret: string | undefined,
  ): Promise<string> {
    const settings = this.requireSettings();
    const now = new Date();
    const code = newOAuthSecret('code');
    const { redirectUri, state } = await this.decide(
      requestId,
      bindingSecret,
      now,
      {
        userId,
        codeHash: code.hash,
        codeExpiresAt: new Date(now.getTime() + OAUTH_TTL.codeSeconds * 1000),
      },
    );
    return authorizationResponseUrl(redirectUri, {
      code: code.plaintext,
      state,
      iss: settings.issuer,
    });
  }

  /** Returns `redirect_uri?error=access_denied&state=…&iss=…`. */
  async deny(
    userId: string,
    requestId: string,
    bindingSecret: string | undefined,
  ): Promise<string> {
    const settings = this.requireSettings();
    const { redirectUri, state } = await this.decide(
      requestId,
      bindingSecret,
      new Date(),
      { userId },
    );
    return authorizationResponseUrl(redirectUri, {
      error: 'access_denied',
      state,
      iss: settings.issuer,
    });
  }

  /**
   * Claims the decision with one conditional update, so of two concurrent
   * decisions exactly one wins and the other sees an expired request.
   */
  private async decide(
    requestId: string,
    bindingSecret: string | undefined,
    now: Date,
    data: { userId: string; codeHash?: string; codeExpiresAt?: Date },
  ): Promise<DecidedRequest> {
    const { count } = await this.prisma.oAuthAuthorizationRequest.updateMany({
      where: pendingRequest(requestId, bindingSecret, now),
      data: { ...data, decidedAt: now },
    });
    if (count !== 1) throw expired();
    const request = await this.prisma.oAuthAuthorizationRequest.findUnique({
      where: { id: requestId },
      select: { redirectUri: true, state: true },
    });
    if (!request) throw expired();
    return request;
  }

  /** Consent operations cannot complete while OAuth is disabled. */
  private requireSettings(): OAuthSettings {
    const settings = readOAuthSettings(this.config);
    if (!settings) throw expired();
    return settings;
  }

  /** Best effort: a failed prune must not block sign-in. */
  private async pruneExpired(now: number): Promise<void> {
    try {
      const stale = await this.prisma.oAuthAuthorizationRequest.findMany({
        where: { expiresAt: { lt: new Date(now - PRUNE_AFTER_EXPIRY_MS) } },
        select: { id: true },
        orderBy: { expiresAt: 'asc' },
        take: PRUNE_BATCH_SIZE,
      });
      if (stale.length === 0) return;
      await this.prisma.oAuthAuthorizationRequest.deleteMany({
        where: { id: { in: stale.map(({ id }) => id) } },
      });
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      this.logger.warn(
        `Pruning expired OAuth authorization requests failed${
          typeof code === 'string' ? ` (${code})` : ''
        }`,
      );
    }
  }
}

/**
 * Undecided, unexpired, and bound to the presented browser secret. A
 * missing secret matches nothing.
 */
function pendingRequest(
  requestId: string,
  bindingSecret: string | undefined,
  now: Date,
) {
  if (
    typeof requestId !== 'string' ||
    requestId === '' ||
    typeof bindingSecret !== 'string' ||
    bindingSecret === ''
  ) {
    throw expired();
  }
  return {
    id: requestId,
    bindingHash: hashToken(bindingSecret),
    decidedAt: null,
    expiresAt: { gt: now },
  };
}
