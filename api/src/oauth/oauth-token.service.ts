import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { hashToken } from '../tokens/token.util';
import { canonicalResource } from './oauth-authorization.service';
import {
  OAUTH_SCOPE,
  OAUTH_TTL,
  readOAuthSettings,
  type OAuthSettings,
} from './oauth-config';
import { OAuthTokenError } from './oauth-errors';
import { newOAuthSecret, verifyPkceS256 } from './oauth-secrets';

/** RFC 6749 §5.1 successful token response. */
export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: typeof OAUTH_TTL.accessSeconds;
  refresh_token: string;
  scope: typeof OAUTH_SCOPE;
}

/** A parsed form body; Fastify turns a repeated parameter into an array. */
export type TokenForm = Record<string, string | undefined>;

const INVALID_CODE = 'Invalid authorization code';
const INVALID_REFRESH_TOKEN = 'Invalid refresh token';

/** Thrown inside a transaction whose conditional claim matched no row. */
class ClaimLost extends Error {}

/**
 * One form parameter. RFC 6749 §3.2 forbids repeating one, and an empty
 * value counts as absent.
 */
function param(form: TokenForm, name: string): string | undefined {
  const value: unknown = form[name];
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') {
    throw new OAuthTokenError('invalid_request', `Repeated ${name} parameter`);
  }
  return value;
}

/** A single, non-empty form parameter; otherwise `invalid_request`. */
export function requiredParam(form: TokenForm, name: string): string {
  const value = param(form, name);
  if (value === undefined) {
    throw new OAuthTokenError('invalid_request', `${name} is required`);
  }
  return value;
}

/** A `resource` sent to the token endpoint must name the granted one. */
function resourceMatches(
  sent: string | undefined,
  granted: string,
  settings: OAuthSettings,
): boolean {
  return (
    sent === undefined || canonicalResource(sent, settings.resource) === granted
  );
}

function invalidCode(): OAuthTokenError {
  return new OAuthTokenError('invalid_grant', INVALID_CODE);
}

function invalidRefreshToken(): OAuthTokenError {
  return new OAuthTokenError('invalid_grant', INVALID_REFRESH_TOKEN);
}

function secondsFrom(now: Date, seconds: number): Date {
  return new Date(now.getTime() + seconds * 1000);
}

interface IssuedPair {
  response: TokenResponse;
  access: { kind: 'ACCESS'; tokenHash: string; expiresAt: Date };
  refresh: { kind: 'REFRESH'; tokenHash: string; expiresAt: Date };
}

/** A fresh access + refresh pair; only hashes go to the database. */
function newPair(now: Date): IssuedPair {
  const access = newOAuthSecret('access');
  const refresh = newOAuthSecret('refresh');
  return {
    response: {
      access_token: access.plaintext,
      token_type: 'Bearer',
      expires_in: OAUTH_TTL.accessSeconds,
      refresh_token: refresh.plaintext,
      scope: OAUTH_SCOPE,
    },
    access: {
      kind: 'ACCESS',
      tokenHash: access.hash,
      expiresAt: secondsFrom(now, OAUTH_TTL.accessSeconds),
    },
    refresh: {
      kind: 'REFRESH',
      tokenHash: refresh.hash,
      expiresAt: secondsFrom(now, OAUTH_TTL.refreshIdleSeconds),
    },
  };
}

/**
 * `POST /oauth/token` and `POST /oauth/revoke`. Codes and refresh tokens
 * are claimed with conditional updates inside a transaction, so of two
 * concurrent redemptions exactly one wins. Never logs a secret.
 */
@Injectable()
export class OAuthTokenService {
  private readonly logger = new Logger(OAuthTokenService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** RFC 6749 §4.1.3 and §6. Throws OAuthTokenError for a refused request. */
  async exchange(form: TokenForm): Promise<TokenResponse> {
    const settings = readOAuthSettings(this.config);
    if (!settings) throw new NotFoundException();

    const grantType = requiredParam(form, 'grant_type');
    if (grantType === 'authorization_code') {
      return this.redeemCode(form, settings);
    }
    if (grantType === 'refresh_token') {
      return this.refresh(form, settings);
    }
    throw new OAuthTokenError(
      'unsupported_grant_type',
      'Only authorization_code and refresh_token are supported',
    );
  }

  /**
   * RFC 7009: revokes the grant behind an access or refresh token. Unknown
   * tokens are ignored, so the endpoint always answers 200.
   */
  async revoke(token: string): Promise<void> {
    if (typeof token !== 'string' || token === '') return;
    const record = await this.prisma.oAuthToken.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { grantId: true },
    });
    if (record) await this.revokeGrant(record.grantId, new Date());
  }

  private async redeemCode(
    form: TokenForm,
    settings: OAuthSettings,
  ): Promise<TokenResponse> {
    const clientId = param(form, 'client_id');
    if (clientId === undefined) {
      throw new OAuthTokenError('invalid_client', 'client_id is required');
    }
    const code = requiredParam(form, 'code');
    const verifier = requiredParam(form, 'code_verifier');
    const redirectUri = requiredParam(form, 'redirect_uri');
    const resource = param(form, 'resource');

    const now = new Date();
    const request = await this.prisma.oAuthAuthorizationRequest.findUnique({
      where: { codeHash: hashToken(code) },
      include: { user: { select: { suspendedAt: true } } },
    });
    if (!request?.userId || !request.codeExpiresAt) throw invalidCode();
    // Only the holder of the verifier can trigger reuse revocation below.
    if (
      request.clientId !== clientId ||
      request.redirectUri !== redirectUri ||
      !verifyPkceS256(verifier, request.codeChallenge) ||
      !resourceMatches(resource, request.resource, settings)
    ) {
      throw invalidCode();
    }
    if (request.exchangedAt) {
      await this.revokeReusedCode(request.id, now);
      throw invalidCode();
    }
    if (request.codeExpiresAt.getTime() <= now.getTime()) throw invalidCode();
    // A suspended account gets no new tokens; access tokens are refused anyway.
    if (request.user?.suspendedAt) throw invalidCode();

    const userId = request.userId;
    const pair = newPair(now);
    try {
      await this.prisma.$transaction(async (tx) => {
        const grant = await tx.oAuthGrant.create({
          data: {
            userId,
            clientId: request.clientId,
            clientName: request.clientName,
            clientHost: request.clientHost,
            scope: request.scope,
            resource: request.resource,
          },
          select: { id: true },
        });
        const { count } = await tx.oAuthAuthorizationRequest.updateMany({
          where: { id: request.id, exchangedAt: null },
          data: { exchangedAt: now, grantId: grant.id },
        });
        if (count !== 1) throw new ClaimLost();
        await tx.oAuthToken.createMany({
          data: [
            { grantId: grant.id, ...pair.access },
            { grantId: grant.id, ...pair.refresh },
          ],
        });
      });
    } catch (error) {
      if (!(error instanceof ClaimLost)) throw error;
      // A concurrent redemption won: this one is a reuse.
      await this.revokeReusedCode(request.id, now);
      throw invalidCode();
    }
    return pair.response;
  }

  private async refresh(
    form: TokenForm,
    settings: OAuthSettings,
  ): Promise<TokenResponse> {
    const presented = requiredParam(form, 'refresh_token');
    const clientId = param(form, 'client_id');
    const resource = param(form, 'resource');

    const now = new Date();
    const token = await this.prisma.oAuthToken.findUnique({
      where: { tokenHash: hashToken(presented) },
      include: {
        grant: { include: { user: { select: { suspendedAt: true } } } },
      },
    });
    if (!token || token.kind !== 'REFRESH') throw invalidRefreshToken();
    const { grant } = token;
    if (
      grant.revokedAt ||
      grant.user.suspendedAt ||
      (clientId !== undefined && clientId !== grant.clientId) ||
      !resourceMatches(resource, grant.resource, settings) ||
      token.expiresAt.getTime() <= now.getTime()
    ) {
      throw invalidRefreshToken();
    }
    if (token.rotatedAt) {
      return this.reusedRefresh(token.rotatedAt, grant.id, now);
    }

    const pair = newPair(now);
    try {
      await this.prisma.$transaction(async (tx) => {
        const next = await tx.oAuthToken.create({
          data: { grantId: grant.id, ...pair.refresh },
          select: { id: true },
        });
        const { count } = await tx.oAuthToken.updateMany({
          where: { id: token.id, rotatedAt: null },
          data: { rotatedAt: now, replacedById: next.id },
        });
        if (count !== 1) throw new ClaimLost();
        await tx.oAuthToken.create({
          data: { grantId: grant.id, ...pair.access },
          select: { id: true },
        });
        await tx.oAuthToken.deleteMany({
          where: { grantId: grant.id, expiresAt: { lte: now } },
        });
      });
    } catch (error) {
      if (!(error instanceof ClaimLost)) throw error;
      // A concurrent refresh rotated it first.
      const rotated = await this.prisma.oAuthToken.findUnique({
        where: { id: token.id },
        select: { rotatedAt: true },
      });
      if (!rotated?.rotatedAt) throw invalidRefreshToken();
      return this.reusedRefresh(rotated.rotatedAt, grant.id, now);
    }
    return pair.response;
  }

  /**
   * An already-rotated refresh token. Within the grace period this is a
   * client racing itself (a 401 retry and a proactive refresh), so it gets
   * a fresh pair from the same grant. Later, it signals a stolen token and
   * revokes the grant.
   */
  private async reusedRefresh(
    rotatedAt: Date,
    grantId: string,
    now: Date,
  ): Promise<TokenResponse> {
    const sinceRotation = now.getTime() - rotatedAt.getTime();
    if (sinceRotation <= OAUTH_TTL.refreshReuseGraceSeconds * 1000) {
      const pair = newPair(now);
      await this.prisma.oAuthToken.createMany({
        data: [
          { grantId, ...pair.access },
          { grantId, ...pair.refresh },
        ],
      });
      this.logger.warn(
        `OAuth refresh token reused within the ${OAUTH_TTL.refreshReuseGraceSeconds} s grace period; issued a new pair for grant ${grantId}`,
      );
      return pair.response;
    }
    await this.revokeGrant(grantId, now);
    this.logger.warn(
      `OAuth refresh token reused after rotation; revoked grant ${grantId}`,
    );
    throw invalidRefreshToken();
  }

  /** RFC 6749 §4.1.2: a reused code revokes the grant it produced. */
  private async revokeReusedCode(requestId: string, now: Date): Promise<void> {
    const request = await this.prisma.oAuthAuthorizationRequest.findUnique({
      where: { id: requestId },
      select: { grantId: true },
    });
    if (!request?.grantId) return;
    await this.revokeGrant(request.grantId, now);
    this.logger.warn(
      `OAuth authorization code reused; revoked grant ${request.grantId}`,
    );
  }

  /** Idempotent: keeps the first revocation time. */
  private async revokeGrant(grantId: string, now: Date): Promise<void> {
    await this.prisma.oAuthGrant.updateMany({
      where: { id: grantId, revokedAt: null },
      data: { revokedAt: now },
    });
  }
}
