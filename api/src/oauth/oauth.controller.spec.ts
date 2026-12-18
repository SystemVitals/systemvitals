import fastifyCookie from '@fastify/cookie';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { OAuthAuthorizationService } from './oauth-authorization.service';
import {
  OAuthClientError,
  OAuthRedirectError,
  OAuthTokenError,
} from './oauth-errors';
import { OAuthTokenService } from './oauth-token.service';
import { OAuthController, renderAuthorizeErrorPage } from './oauth.controller';

const ISSUER = 'https://api.example.com';
const METADATA_PATH = '/.well-known/oauth-authorization-server';
const AUTHORIZE_PATH = '/oauth/authorize';
const CONSENT_URL = 'https://app.example.com/oauth/consent?request=req_-1';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const TOKEN_PATH = '/oauth/token';
const REVOKE_PATH = '/oauth/revoke';
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

/** A route handler, the target @Throttle() writes its metadata to. */
function handler(name: keyof OAuthController): object {
  return Object.getOwnPropertyDescriptor(OAuthController.prototype, name)
    ?.value as object;
}

describe('OAuthController', () => {
  let app: NestFastifyApplication;
  let env: Record<string, string | undefined>;
  const authorization = { start: jest.fn() };
  const tokens = { exchange: jest.fn(), revoke: jest.fn() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 10 }] }),
      ],
      controllers: [OAuthController],
      providers: [
        {
          provide: ConfigService,
          useValue: { get: (key: string) => env[key] },
        },
        { provide: OAuthAuthorizationService, useValue: authorization },
        { provide: OAuthTokenService, useValue: tokens },
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    // buildApp() registers the same plugin.
    await app.register(fastifyCookie);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  beforeEach(() => {
    env = {
      OAUTH_ISSUER: ISSUER,
      MCP_RESOURCE_URL: 'https://mcp.example.com/mcp',
    };
    authorization.start.mockReset();
    tokens.exchange.mockReset();
    tokens.revoke.mockReset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /.well-known/oauth-authorization-server', () => {
    it('serves the RFC 8414 metadata document', async () => {
      const response = await app.inject({ method: 'GET', url: METADATA_PATH });

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/^application\/json/);
      expect(response.json()).toStrictEqual({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/oauth/authorize`,
        token_endpoint: `${ISSUER}/oauth/token`,
        revocation_endpoint: `${ISSUER}/oauth/revoke`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true,
        scopes_supported: ['health:read'],
      });
    });

    it('is not throttled, since clients discover from shared egress IPs', async () => {
      for (let i = 0; i < 15; i++) {
        const response = await app.inject({
          method: 'GET',
          url: METADATA_PATH,
        });
        expect(response.statusCode).toBe(200);
      }
    });

    it('returns 404 when MCP_RESOURCE_URL is unset', async () => {
      env.MCP_RESOURCE_URL = undefined;

      const response = await app.inject({ method: 'GET', url: METADATA_PATH });

      expect(response.statusCode).toBe(404);
    });

    it('returns 404 when OAUTH_ISSUER is unset', async () => {
      env.OAUTH_ISSUER = undefined;

      const response = await app.inject({ method: 'GET', url: METADATA_PATH });

      expect(response.statusCode).toBe(404);
    });
  });

  describe('GET /oauth/authorize', () => {
    function cookieAttributes(header: unknown): string[] {
      expect(typeof header).toBe('string');
      return (header as string).split('; ').sort();
    }

    it('binds the browser with a cookie and redirects to the consent page', async () => {
      authorization.start.mockResolvedValue({
        consentUrl: CONSENT_URL,
        requestId: 'req_-1',
        bindingSecret: 'binding-secret',
      });

      const response = await app.inject({
        method: 'GET',
        url: `${AUTHORIZE_PATH}?response_type=code&client_id=${encodeURIComponent('https://claude.ai/client.json')}&state=s1`,
      });

      expect(response.statusCode).toBe(302);
      expect(response.headers.location).toBe(CONSENT_URL);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(cookieAttributes(response.headers['set-cookie'])).toEqual(
        [
          'sv_oauth_req_-1=binding-secret',
          'Max-Age=600',
          'Path=/',
          'HttpOnly',
          'Secure',
          'SameSite=Lax',
        ].sort(),
      );
      expect(authorization.start).toHaveBeenCalledWith(
        expect.objectContaining({
          response_type: 'code',
          client_id: 'https://claude.ai/client.json',
          state: 's1',
        }),
      );
    });

    it('omits Secure on a localhost issuer', async () => {
      env.OAUTH_ISSUER = 'http://localhost:8888';
      authorization.start.mockResolvedValue({
        consentUrl: CONSENT_URL,
        requestId: 'req_-1',
        bindingSecret: 'binding-secret',
      });

      const response = await app.inject({ method: 'GET', url: AUTHORIZE_PATH });

      expect(response.statusCode).toBe(302);
      expect(cookieAttributes(response.headers['set-cookie'])).not.toContain(
        'Secure',
      );
    });

    it('redirects request errors back to the client with state and iss', async () => {
      authorization.start.mockRejectedValue(
        new OAuthRedirectError({
          redirectUri: REDIRECT,
          error: 'invalid_scope',
          state: 's1',
        }),
      );

      const response = await app.inject({ method: 'GET', url: AUTHORIZE_PATH });

      expect(response.statusCode).toBe(302);
      expect(response.headers.location).toBe(
        `${REDIRECT}?error=invalid_scope&state=s1&iss=${encodeURIComponent(ISSUER)}`,
      );
      expect(response.headers['set-cookie']).toBeUndefined();
    });

    it('answers an untrusted client with a 400 HTML page and no redirect', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
      authorization.start.mockRejectedValue(
        new OAuthClientError('unsupported_client'),
      );

      const response = await app.inject({ method: 'GET', url: AUTHORIZE_PATH });

      expect(response.statusCode).toBe(400);
      expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['content-security-policy']).toContain(
        "default-src 'none'",
      );
      expect(response.headers.location).toBeUndefined();
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(response.body).toContain('This app is not supported yet.');
    });

    it('logs why a client failed to verify, without request secrets', async () => {
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      authorization.start.mockRejectedValue(
        new OAuthClientError('metadata_unavailable', {
          cause: new Error('Client metadata answered HTTP 403'),
        }),
      );
      const query = new URLSearchParams({
        client_id: 'https://claude.ai/oauth/client.json?tenant=client-query',
        state: 'state-secret',
        code_challenge: 'challenge-secret',
        redirect_uri: `${REDIRECT}?from=redirect-query`,
      });

      const response = await app.inject({
        method: 'GET',
        url: `${AUTHORIZE_PATH}?${query.toString()}`,
        headers: { cookie: 'sv_oauth_req=cookie-secret' },
      });

      expect(response.statusCode).toBe(400);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        'Refused an OAuth client: metadata_unavailable; client host claude.ai; cause: Client metadata answered HTTP 403',
      );
      const logged = JSON.stringify(warn.mock.calls);
      for (const secret of [
        'state-secret',
        'challenge-secret',
        'redirect-query',
        'client-query',
        'cookie-secret',
        'auth_callback',
      ]) {
        expect(logged).not.toContain(secret);
      }
    });

    it('logs a client failure without a parsable client_id or a cause', async () => {
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      authorization.start.mockRejectedValue(
        new OAuthClientError('invalid_client_id'),
      );

      await app.inject({
        method: 'GET',
        url: `${AUTHORIZE_PATH}?client_id=not-a-url&state=state-secret`,
      });

      expect(warn).toHaveBeenCalledWith(
        'Refused an OAuth client: invalid_client_id; no client host',
      );
    });

    it('lets unexpected failures surface as a 500', async () => {
      const logged = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      authorization.start.mockRejectedValue(new Error('database down'));

      const response = await app.inject({ method: 'GET', url: AUTHORIZE_PATH });

      expect(response.statusCode).toBe(500);
      expect(response.headers.location).toBeUndefined();
      expect(logged).toHaveBeenCalled();
      logged.mockRestore();
    });

    it('returns 404 while OAuth is disabled', async () => {
      env.MCP_RESOURCE_URL = undefined;

      const response = await app.inject({ method: 'GET', url: AUTHORIZE_PATH });

      expect(response.statusCode).toBe(404);
      expect(authorization.start).not.toHaveBeenCalled();
    });

    it('is throttled at 60 requests per minute', () => {
      const handler = Object.getOwnPropertyDescriptor(
        OAuthController.prototype,
        'authorize',
      )?.value as object;

      expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(60);
      expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(60_000);
    });
  });

  describe('POST /oauth/token', () => {
    const PAIR = {
      access_token: 'svo_access',
      token_type: 'Bearer',
      expires_in: 3600,
      refresh_token: 'svr_refresh',
      scope: 'health:read',
    };

    it('exchanges the form-encoded grant and is never cached', async () => {
      tokens.exchange.mockResolvedValue(PAIR);

      const response = await app.inject({
        method: 'POST',
        url: TOKEN_PATH,
        headers: FORM,
        payload: `grant_type=authorization_code&code=svc_abc&code_verifier=${'v'.repeat(43)}&client_id=${encodeURIComponent('https://claude.ai/client.json')}&redirect_uri=${encodeURIComponent(REDIRECT)}`,
      });

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/^application\/json/);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toStrictEqual(PAIR);
      expect(tokens.exchange).toHaveBeenCalledWith({
        grant_type: 'authorization_code',
        code: 'svc_abc',
        code_verifier: 'v'.repeat(43),
        client_id: 'https://claude.ai/client.json',
        redirect_uri: REDIRECT,
      });
    });

    it.each<[OAuthTokenError, number, Record<string, string>]>([
      [
        new OAuthTokenError('invalid_grant', 'Invalid authorization code'),
        400,
        {
          error: 'invalid_grant',
          error_description: 'Invalid authorization code',
        },
      ],
      [
        new OAuthTokenError('unsupported_grant_type'),
        400,
        { error: 'unsupported_grant_type' },
      ],
      [
        new OAuthTokenError('invalid_client', 'client_id is required'),
        401,
        { error: 'invalid_client', error_description: 'client_id is required' },
      ],
    ])(
      'answers %s with the RFC 6749 JSON error shape',
      async (error, status, body) => {
        tokens.exchange.mockRejectedValue(error);

        const response = await app.inject({
          method: 'POST',
          url: TOKEN_PATH,
          headers: FORM,
          payload: 'grant_type=refresh_token&refresh_token=svr_x',
        });

        expect(response.statusCode).toBe(status);
        expect(response.headers['content-type']).toMatch(/^application\/json/);
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.json()).toStrictEqual(body);
      },
    );

    it('passes an empty form when the body is missing', async () => {
      tokens.exchange.mockRejectedValue(
        new OAuthTokenError('invalid_request', 'grant_type is required'),
      );

      const response = await app.inject({ method: 'POST', url: TOKEN_PATH });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toStrictEqual({
        error: 'invalid_request',
        error_description: 'grant_type is required',
      });
      expect(tokens.exchange).toHaveBeenCalledWith({});
    });

    it('lets unexpected failures surface as an uncached 500', async () => {
      const logged = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      tokens.exchange.mockRejectedValue(new Error('database down'));

      const response = await app.inject({
        method: 'POST',
        url: TOKEN_PATH,
        headers: FORM,
        payload: 'grant_type=refresh_token&refresh_token=svr_x',
      });

      expect(response.statusCode).toBe(500);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).not.toContain('svr_x');
      expect(logged).toHaveBeenCalled();
      logged.mockRestore();
    });

    it('token route allows shared egress IPs', () => {
      expect(
        Reflect.getMetadata('THROTTLER:LIMITdefault', handler('token')),
      ).toBe(600);
      expect(
        Reflect.getMetadata('THROTTLER:TTLdefault', handler('token')),
      ).toBe(60_000);
    });
  });

  describe('POST /oauth/revoke', () => {
    it('revokes the token and answers 200 with no body', async () => {
      tokens.revoke.mockResolvedValue(undefined);

      const response = await app.inject({
        method: 'POST',
        url: REVOKE_PATH,
        headers: FORM,
        payload: 'token=svr_refresh&token_type_hint=refresh_token',
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toBe('');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(tokens.revoke).toHaveBeenCalledWith('svr_refresh');
    });

    it.each([
      ['a missing token', '', 'token is required'],
      ['a repeated token', 'token=a&token=b', 'Repeated token parameter'],
    ])(
      'answers %s with invalid_request',
      async (_name, payload, description) => {
        const response = await app.inject({
          method: 'POST',
          url: REVOKE_PATH,
          headers: FORM,
          payload,
        });

        expect(response.statusCode).toBe(400);
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.json()).toStrictEqual({
          error: 'invalid_request',
          error_description: description,
        });
        expect(tokens.revoke).not.toHaveBeenCalled();
      },
    );

    it('revoke route allows shared egress IPs', () => {
      expect(
        Reflect.getMetadata('THROTTLER:LIMITdefault', handler('revoke')),
      ).toBe(600);
      expect(
        Reflect.getMetadata('THROTTLER:TTLdefault', handler('revoke')),
      ).toBe(60_000);
    });
  });

  describe('while OAuth is disabled', () => {
    it.each([
      ['GET', AUTHORIZE_PATH],
      ['POST', TOKEN_PATH],
      ['POST', REVOKE_PATH],
    ] as const)('%s %s returns 404', async (method, url) => {
      env.MCP_RESOURCE_URL = undefined;

      const response = await app.inject({
        method,
        url,
        headers: method === 'POST' ? FORM : {},
        payload: method === 'POST' ? 'grant_type=refresh_token&token=x' : '',
      });

      expect(response.statusCode).toBe(404);
      expect(authorization.start).not.toHaveBeenCalled();
      expect(tokens.exchange).not.toHaveBeenCalled();
      expect(tokens.revoke).not.toHaveBeenCalled();
    });
  });

  describe('renderAuthorizeErrorPage', () => {
    it('escapes the message it shows', () => {
      const page = renderAuthorizeErrorPage(
        `<script>alert("x")</script> & 'q'`,
      );

      expect(page).toContain(
        '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39;',
      );
      expect(page).not.toContain('<script>');
    });
  });
});
