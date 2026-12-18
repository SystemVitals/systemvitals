import fastifyCookie from '@fastify/cookie';
import { ConfigService } from '@nestjs/config';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { OAuthAuthorizationService } from './oauth-authorization.service';
import { OAuthClientError, OAuthRedirectError } from './oauth-errors';
import { OAuthController, renderAuthorizeErrorPage } from './oauth.controller';

const ISSUER = 'https://api.example.com';
const METADATA_PATH = '/.well-known/oauth-authorization-server';
const AUTHORIZE_PATH = '/oauth/authorize';
const CONSENT_URL = 'https://app.example.com/oauth/consent?request=req_-1';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

describe('OAuthController', () => {
  let app: NestFastifyApplication;
  let env: Record<string, string | undefined>;
  const authorization = { start: jest.fn() };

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

    it('lets unexpected failures surface as a 500', async () => {
      authorization.start.mockRejectedValue(new Error('database down'));

      const response = await app.inject({ method: 'GET', url: AUTHORIZE_PATH });

      expect(response.statusCode).toBe(500);
      expect(response.headers.location).toBeUndefined();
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
