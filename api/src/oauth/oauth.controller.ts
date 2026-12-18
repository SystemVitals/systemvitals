import {
  Body,
  Controller,
  Get,
  Logger,
  NotFoundException,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  authorizationErrorUrl,
  bindingCookieName,
  bindingCookieOptions,
  OAuthAuthorizationService,
  type AuthorizationStart,
} from './oauth-authorization.service';
import {
  OAUTH_SCOPE,
  readOAuthSettings,
  type OAuthSettings,
} from './oauth-config';
import {
  OAuthClientError,
  OAuthRedirectError,
  OAuthTokenError,
} from './oauth-errors';
import {
  OAuthTokenService,
  requiredParam,
  type TokenForm,
} from './oauth-token.service';

/** RFC 8414 authorization server metadata. */
export interface AuthorizationServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  revocation_endpoint: string;
  response_types_supported: string[];
  grant_types_supported: string[];
  code_challenge_methods_supported: string[];
  token_endpoint_auth_methods_supported: string[];
  client_id_metadata_document_supported: boolean;
  authorization_response_iss_parameter_supported: boolean;
  scopes_supported: string[];
}

export function authorizationServerMetadata({
  issuer,
}: OAuthSettings): AuthorizationServerMetadata {
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    // Public clients only; Claude uses CIMD only when "none" is listed.
    token_endpoint_auth_methods_supported: ['none'],
    client_id_metadata_document_supported: true,
    // ChatGPT uses its stable redirect only when `iss` is returned (RFC 9207).
    authorization_response_iss_parameter_supported: true,
    scopes_supported: [OAUTH_SCOPE],
  };
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

/** The page loads nothing and cannot be framed. */
const ERROR_PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * Plain error page for an authorization request whose client or
 * redirect_uri cannot be trusted. Everything it shows is escaped.
 */
export function renderAuthorizeErrorPage(message: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>SystemVitals - Cannot connect this app</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#111}h1{font-size:1.25rem}</style>
</head>
<body>
<main>
<h1>Cannot connect this app</h1>
<p>${escapeHtml(message)}</p>
<p>Start again from Claude or ChatGPT.</p>
</main>
</body>
</html>
`;
}

/** Longest DNS name: caps what an arbitrary client_id can put in a log. */
const MAX_LOGGED_HOST_LENGTH = 253;

/** Host of the client_id URL when it parses; never the rest of the URL. */
function clientHostOf(query: unknown): string | undefined {
  const clientId = (query as Record<string, unknown> | null | undefined)
    ?.client_id;
  if (typeof clientId !== 'string') return undefined;
  try {
    return (
      new URL(clientId).hostname.slice(0, MAX_LOGGED_HOST_LENGTH) || undefined
    );
  } catch {
    return undefined;
  }
}

/**
 * Operator log line for a client the authorize endpoint refused: the
 * reason, the client host and the cause. It never includes `state`,
 * `code_challenge`, `redirect_uri`, cookies or tokens.
 */
function describeClientError(error: OAuthClientError, query: unknown): string {
  const host = clientHostOf(query);
  const parts = [
    `Refused an OAuth client: ${error.reason}`,
    host ? `client host ${host}` : 'no client host',
  ];
  if (error.cause instanceof Error) parts.push(`cause: ${error.cause.message}`);
  // One line per event, whatever the cause message holds.
  return parts.join('; ').replace(/\p{Cc}+/gu, ' ');
}

/**
 * The parsed form body, or an empty form when there is none. Parameter
 * values are checked by the token service.
 */
function formBody(body: unknown): TokenForm {
  return body !== null && typeof body === 'object' && !Array.isArray(body)
    ? (body as TokenForm)
    : {};
}

/**
 * Claude's and ChatGPT's backends call the token and revocation endpoints
 * for all their users from a few shared egress IPs.
 */
const SHARED_EGRESS_THROTTLE = { default: { limit: 600, ttl: 60_000 } };

/**
 * OAuth 2.1 authorization server endpoints. Every route answers 404 while
 * OAuth is disabled (MCP_RESOURCE_URL or OAUTH_ISSUER unset).
 */
@UseGuards(ThrottlerGuard)
@Controller()
export class OAuthController {
  private readonly logger = new Logger(OAuthController.name);

  constructor(
    private readonly config: ConfigService,
    private readonly authorization: OAuthAuthorizationService,
    private readonly tokens: OAuthTokenService,
  ) {}

  // Static and cheap; clients discover it from shared egress IPs.
  @SkipThrottle()
  @Get('.well-known/oauth-authorization-server')
  metadata(): AuthorizationServerMetadata {
    return authorizationServerMetadata(this.settings());
  }

  /**
   * Starts an authorization: stores the pending request, binds it to this
   * browser with a cookie and sends the user to the consent page. An
   * untrusted client or redirect_uri gets an error page, never a redirect.
   */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('oauth/authorize')
  async authorize(
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const settings = this.settings();
    void reply.header('cache-control', 'no-store');

    let started: AuthorizationStart;
    try {
      // A repeated parameter arrives as an array; start() rejects it.
      started = await this.authorization.start(
        (request.query ?? {}) as Record<string, string | undefined>,
      );
    } catch (error) {
      if (error instanceof OAuthRedirectError) {
        await reply.redirect(
          authorizationErrorUrl(error, settings.issuer),
          302,
        );
        return;
      }
      if (error instanceof OAuthClientError) {
        // Not an HttpException, so nothing else records why the client failed.
        this.logger.warn(describeClientError(error, request.query));
        await reply
          .code(400)
          .header('content-type', 'text/html; charset=utf-8')
          .header('content-security-policy', ERROR_PAGE_CSP)
          .send(renderAuthorizeErrorPage(error.message));
        return;
      }
      throw error;
    }

    void reply.setCookie(
      bindingCookieName(started.requestId),
      started.bindingSecret,
      bindingCookieOptions(settings.issuer),
    );
    await reply.redirect(started.consentUrl, 302);
  }

  /**
   * RFC 6749 token endpoint (form-encoded): redeems an authorization code
   * or rotates a refresh token.
   */
  @Throttle(SHARED_EGRESS_THROTTLE)
  @Post('oauth/token')
  token(@Body() body: unknown, @Res() reply: FastifyReply): Promise<void> {
    return this.answer(reply, () => this.tokens.exchange(formBody(body)));
  }

  /**
   * RFC 7009 revocation endpoint (form-encoded): revokes the grant behind
   * an access or refresh token. Unknown tokens also get a 200.
   */
  @Throttle(SHARED_EGRESS_THROTTLE)
  @Post('oauth/revoke')
  revoke(@Body() body: unknown, @Res() reply: FastifyReply): Promise<void> {
    return this.answer(reply, () =>
      this.tokens.revoke(requiredParam(formBody(body), 'token')),
    );
  }

  /**
   * Sends what `work` resolves to with a 200, or an OAuthTokenError as the
   * RFC 6749 §5.2 JSON error. Nothing here may be cached.
   */
  private async answer(
    reply: FastifyReply,
    work: () => Promise<unknown>,
  ): Promise<void> {
    void reply.header('cache-control', 'no-store');
    this.settings();
    let result: unknown;
    try {
      result = await work();
    } catch (error) {
      if (!(error instanceof OAuthTokenError)) throw error;
      await reply.code(error.status).send(error.toBody());
      return;
    }
    await reply.code(200).send(result);
  }

  private settings(): OAuthSettings {
    const settings = readOAuthSettings(this.config);
    if (!settings) throw new NotFoundException();
    return settings;
  }
}
