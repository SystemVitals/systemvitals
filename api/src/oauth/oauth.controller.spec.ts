import { ConfigService } from '@nestjs/config';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { OAuthController } from './oauth.controller';

const ISSUER = 'https://api.example.com';
const METADATA_PATH = '/.well-known/oauth-authorization-server';

describe('OAuthController', () => {
  let app: NestFastifyApplication;
  let env: Record<string, string | undefined>;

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
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  beforeEach(() => {
    env = {
      OAUTH_ISSUER: ISSUER,
      MCP_RESOURCE_URL: 'https://mcp.example.com/mcp',
    };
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
});
