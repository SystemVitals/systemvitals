import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { buildApp } from '../src/main';

const PROBE_PATH = '/__e2e/oauth-transport';

// The OAuth token and revoke endpoints are form-encoded (RFC 6749), and the
// authorization flow binds the browser with a cookie. Both must be parsed by
// the application buildApp() produces.
describe('OAuth transport (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await buildApp();
    await app.init();
    const fastify = app.getHttpAdapter().getInstance();
    fastify.post(PROBE_PATH, (request) => ({
      body: request.body,
      cookies: request.cookies,
    }));
    await fastify.ready();
  });

  afterAll(async () => app.close());

  it('parses application/x-www-form-urlencoded bodies', async () => {
    const response = await app.inject({
      method: 'POST',
      url: PROBE_PATH,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload:
        'grant_type=authorization_code&code=svc_abc&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json<{ body: unknown }>().body).toEqual({
      grant_type: 'authorization_code',
      code: 'svc_abc',
      redirect_uri: 'https://claude.ai/cb',
    });
  });

  it('parses request cookies and can set them', async () => {
    const response = await app.inject({
      method: 'POST',
      url: PROBE_PATH,
      headers: {
        'content-type': 'application/json',
        cookie: 'sv_oauth_abc=binding-secret; other=1',
      },
      payload: {},
    });

    expect(response.statusCode).toBe(200);
    expect(response.json<{ cookies: unknown }>().cookies).toEqual({
      sv_oauth_abc: 'binding-secret',
      other: '1',
    });
    expect(
      app.getHttpAdapter().getInstance().hasReplyDecorator('setCookie'),
    ).toBe(true);
  });
});
