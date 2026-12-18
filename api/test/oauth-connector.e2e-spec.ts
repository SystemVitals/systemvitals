import { createHash, randomBytes } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { buildApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { ClientMetadataResolver } from '../src/oauth/client-metadata';
import { hashToken } from '../src/tokens/token.util';
import { cleanupTestUsers } from './cleanup-test-users';

const CLIENT_ID = 'https://claude.ai/oauth/claude-code-client-metadata';
const REDIRECT_URI = 'https://claude.ai/api/mcp/auth_callback';
const OAUTH_DENIED = 'OAuth credential cannot access this operation';

interface GqlResult {
  data?: Record<string, unknown> | null;
  errors?: Array<{ message: string; extensions?: { code?: string } }>;
}

async function signup(app: NestFastifyApplication, email: string) {
  const r = await app.inject({
    method: 'POST',
    url: '/auth/signup',
    payload: { email, password: 'supersecret1' },
  });
  return (JSON.parse(r.body) as { token: string }).token;
}

async function gql(
  app: NestFastifyApplication,
  token: string,
  query: string,
  variables?: unknown,
  cookie?: string,
): Promise<GqlResult> {
  const r = await app.inject({
    method: 'POST',
    url: '/graphql',
    headers: {
      authorization: `Bearer ${token}`,
      ...(cookie ? { cookie } : {}),
    },
    payload: { query, variables },
  });
  return JSON.parse(r.body) as GqlResult;
}

function newPkce() {
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

interface Started {
  requestId: string;
  cookie: string;
  verifier: string;
}

async function authorize(app: NestFastifyApplication): Promise<Started> {
  const { verifier, challenge } = newPkce();
  const qs = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    state: 'state-' + randomBytes(6).toString('hex'),
    code_challenge: challenge,
    code_challenge_method: 'S256',
    scope: 'health:read',
    resource: 'http://localhost:8787/mcp',
  });
  const r = await app.inject({ method: 'GET', url: `/oauth/authorize?${qs}` });
  expect(r.statusCode).toBe(302);
  const location = new URL(r.headers.location as string);
  expect(location.pathname).toBe('/oauth/consent');
  const requestId = location.searchParams.get('request')!;
  const raw = ([] as string[]).concat(r.headers['set-cookie'] ?? []);
  const cookie = raw
    .map((c) => c.split(';')[0])
    .find((c) => c.startsWith(`sv_oauth_${requestId}=`));
  expect(cookie).toBeDefined();
  return { requestId, cookie: cookie!, verifier };
}

const APPROVE = `mutation ($id: ID!) { approveOAuthAuthorization(id: $id) { redirectUrl } }`;

function redirectParams(result: GqlResult) {
  const url = new URL(
    (result.data as { approveOAuthAuthorization: { redirectUrl: string } })
      .approveOAuthAuthorization.redirectUrl,
  );
  return url.searchParams;
}

async function tokenRequest(
  app: NestFastifyApplication,
  form: Record<string, string>,
) {
  const r = await app.inject({
    method: 'POST',
    url: '/oauth/token',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams(form).toString(),
  });
  return {
    status: r.statusCode,
    body: JSON.parse(r.body) as Record<string, string>,
  };
}

const codeForm = (code: string, verifier: string) => ({
  grant_type: 'authorization_code',
  code,
  code_verifier: verifier,
  client_id: CLIENT_ID,
  redirect_uri: REDIRECT_URI,
});

describe('OAuth connector flow (e2e)', () => {
  const stamp = Date.now();
  const emailA = `oauth-a+${stamp}@example.com`;
  const emailB = `oauth-b+${stamp}@example.com`;
  const emailAdmin = `oauth-admin+${stamp}@example.com`;
  let app: NestFastifyApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let sessionA: string;
  let orgA: string;
  let checkId: string;

  /** A full authorize + approve + code exchange for user A. */
  async function connect() {
    const started = await authorize(app);
    const approved = await gql(
      app,
      sessionA,
      APPROVE,
      { id: started.requestId },
      started.cookie,
    );
    expect(approved.errors).toBeUndefined();
    const params = redirectParams(approved);
    const exchanged = await tokenRequest(
      app,
      codeForm(params.get('code')!, started.verifier),
    );
    expect(exchanged.status).toBe(200);
    return { started, params, tokens: exchanged.body };
  }

  beforeAll(async () => {
    app = await buildApp();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);
    // Never touch the network: stand in for the CIMD fetch.
    jest.spyOn(app.get(ClientMetadataResolver), 'resolve').mockResolvedValue({
      clientId: CLIENT_ID,
      clientName: 'Claude',
      clientHost: 'claude.ai',
      redirectUris: [REDIRECT_URI],
    });

    await cleanupTestUsers(prisma, [emailA, emailB, emailAdmin]);
    sessionA = await signup(app, emailA);
    const me = await gql(
      app,
      sessionA,
      `query { me { organizations { id } } }`,
    );
    orgA = (me.data as { me: { organizations: Array<{ id: string }> } }).me
      .organizations[0].id;
    const created = await gql(
      app,
      sessionA,
      `mutation ($o: ID!) { createCheck(organizationId: $o, name: "Backup", graceSeconds: 60, periodSeconds: 300) { id } }`,
      { o: orgA },
    );
    expect(created.errors).toBeUndefined();
    checkId = (created.data as { createCheck: { id: string } }).createCheck.id;
    await prisma.check.update({
      where: { id: checkId },
      data: { status: 'DOWN' },
    });
  });

  afterAll(async () => {
    try {
      await cleanupTestUsers(prisma, [emailA, emailB, emailAdmin]);
    } finally {
      await app.close();
    }
  });

  it('serves authorization server metadata', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/.well-known/oauth-authorization-server',
    });
    expect(r.statusCode).toBe(200);
    const body = JSON.parse(r.body) as Record<string, unknown>;
    expect(body.issuer).toBe('http://localhost:8888');
    expect(body.scopes_supported).toEqual(['health:read']);
  });

  it('full OAuth flow', async () => {
    const started = await authorize(app);

    const described = await gql(
      app,
      sessionA,
      `query ($id: ID!) { oauthAuthorizationRequest(id: $id) { id clientName clientHost scope } }`,
      { id: started.requestId },
      started.cookie,
    );
    expect(described.errors).toBeUndefined();
    expect(described.data?.oauthAuthorizationRequest).toMatchObject({
      clientName: 'Claude',
      clientHost: 'claude.ai',
      scope: 'health:read',
    });

    const approved = await gql(
      app,
      sessionA,
      APPROVE,
      { id: started.requestId },
      started.cookie,
    );
    expect(approved.errors).toBeUndefined();
    const params = redirectParams(approved);
    expect(params.get('state')).toMatch(/^state-/);
    expect(params.get('iss')).toBe('http://localhost:8888');
    expect(params.get('code')).toMatch(/^svc_/);

    const exchanged = await tokenRequest(
      app,
      codeForm(params.get('code')!, started.verifier),
    );
    expect(exchanged.status).toBe(200);
    expect(exchanged.body.access_token).toMatch(/^svo_/);
    expect(exchanged.body.refresh_token).toMatch(/^svr_/);
    const access = exchanged.body.access_token;

    // Allowed operations.
    const down = await gql(app, access, `{ accountDownChecks { id } }`);
    expect(down.errors).toBeUndefined();
    expect(down.data?.accountDownChecks).toEqual([{ id: checkId }]);
    const overview = await gql(
      app,
      access,
      `{ healthOverview(range: WEEK) { organizationCount checkCount } }`,
    );
    expect(overview.errors).toBeUndefined();
    expect(overview.data?.healthOverview).toMatchObject({
      organizationCount: 1,
      checkCount: 1,
    });
    const evidence = await gql(
      app,
      access,
      `query ($id: ID!) { checkEvidence(id: $id) { id status } }`,
      { id: checkId },
    );
    expect(evidence.errors).toBeUndefined();
    const credential = await gql(
      app,
      access,
      `{ apiCredential { credentialMode } }`,
    );
    expect(credential.errors).toBeUndefined();
    expect(
      (credential.data as { apiCredential: { credentialMode: string } })
        .apiCredential.credentialMode,
    ).toBe('OAUTH');

    // Everything else is denied.
    const check = await gql(
      app,
      access,
      `query ($id: ID!) { check(id: $id) { target } }`,
      { id: checkId },
    );
    expect(check.errors?.[0].message).toBe(OAUTH_DENIED);
    const account = await gql(
      app,
      access,
      `{ accountOverview(range: WEEK) { checkCount } }`,
    );
    expect(account.errors?.[0].message).toBe(OAUTH_DENIED);
    // Session-only consent operations are closed to OAuth tokens too.
    const apps = await gql(app, access, `{ connectedApps { id } }`);
    expect(apps.errors).toBeDefined();

    // Refresh.
    const refreshed = await tokenRequest(app, {
      grant_type: 'refresh_token',
      refresh_token: exchanged.body.refresh_token,
      client_id: CLIENT_ID,
    });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.access_token).toMatch(/^svo_/);
    expect(refreshed.body.refresh_token).not.toBe(exchanged.body.refresh_token);
    const newAccess = refreshed.body.access_token;
    expect(
      (await gql(app, newAccess, `{ accountDownChecks { id } }`)).errors,
    ).toBeUndefined();

    // Revoke from the connected-apps list.
    const listed = await gql(
      app,
      sessionA,
      `{ connectedApps { id clientName clientHost } }`,
    );
    const connected = (
      listed.data as {
        connectedApps: Array<{ id: string; clientHost: string }>;
      }
    ).connectedApps;
    expect(connected.length).toBeGreaterThanOrEqual(1);
    const revoked = await gql(
      app,
      sessionA,
      `mutation ($id: ID!) { revokeConnectedApp(id: $id) }`,
      { id: connected[0].id },
    );
    expect(revoked.data?.revokeConnectedApp).toBe(true);

    // Contract the hosted MCP service relies on.
    for (const token of [access, newAccess]) {
      const after = await gql(app, token, `{ accountDownChecks { id } }`);
      expect(after.errors?.[0].extensions?.code).toBe('UNAUTHENTICATED');
    }
    const afterRefresh = await tokenRequest(app, {
      grant_type: 'refresh_token',
      refresh_token: refreshed.body.refresh_token,
    });
    expect(afterRefresh.status).toBe(400);
    expect(afterRefresh.body.error).toBe('invalid_grant');
  });

  it('approval without the binding cookie fails', async () => {
    const started = await authorize(app);
    const result = await gql(app, sessionA, APPROVE, {
      id: started.requestId,
    });
    expect(result.errors?.[0].message).toBe('Authorization request expired');
    // A cookie for another request does not help either.
    const other = await authorize(app);
    const wrong = await gql(
      app,
      sessionA,
      APPROVE,
      { id: started.requestId },
      other.cookie,
    );
    expect(wrong.errors?.[0].message).toBe('Authorization request expired');
  });

  it('impersonated session cannot approve', async () => {
    const admin = await signup(app, emailAdmin);
    expect(admin).toBeTruthy();
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: emailAdmin },
    });
    const userA = await prisma.user.findUniqueOrThrow({
      where: { email: emailA },
    });
    const impersonation = jwt.sign({
      sub: userA.id,
      email: emailA,
      act: adminUser.id,
    });
    const started = await authorize(app);
    const result = await gql(
      app,
      impersonation,
      APPROVE,
      { id: started.requestId },
      started.cookie,
    );
    expect(result.errors).toBeDefined();
    expect(result.data?.approveOAuthAuthorization ?? null).toBeNull();
    // The request is still pending: the real session can approve it.
    const ok = await gql(
      app,
      sessionA,
      APPROVE,
      { id: started.requestId },
      started.cookie,
    );
    expect(ok.errors).toBeUndefined();
  });

  it('leaving an organization drops it from healthOverview', async () => {
    const sessionB = await signup(app, emailB);
    const userB = await prisma.user.findUniqueOrThrow({
      where: { email: emailB },
    });
    await prisma.membership.create({
      data: { userId: userB.id, organizationId: orgA, role: 'MEMBER' },
    });
    const started = await authorize(app);
    const approved = await gql(
      app,
      sessionB,
      APPROVE,
      { id: started.requestId },
      started.cookie,
    );
    expect(approved.errors).toBeUndefined();
    const exchanged = await tokenRequest(
      app,
      codeForm(redirectParams(approved).get('code')!, started.verifier),
    );
    const access = exchanged.body.access_token;
    const query = `{ healthOverview(range: WEEK) { organizationCount checkCount } }`;
    const before = await gql(app, access, query);
    expect(before.data?.healthOverview).toMatchObject({
      organizationCount: 2,
      checkCount: 1,
    });

    const left = await gql(
      app,
      sessionB,
      `mutation ($o: ID!) { leaveOrganization(organizationId: $o) }`,
      { o: orgA },
    );
    expect(left.errors).toBeUndefined();
    const after = await gql(app, access, query);
    expect(after.errors).toBeUndefined();
    expect(after.data?.healthOverview).toMatchObject({
      organizationCount: 1,
      checkCount: 0,
    });
  });

  describe('concurrency against PostgreSQL', () => {
    it('concurrent code redemption yields exactly one token pair', async () => {
      const started = await authorize(app);
      const approved = await gql(
        app,
        sessionA,
        APPROVE,
        { id: started.requestId },
        started.cookie,
      );
      const code = redirectParams(approved).get('code')!;
      const form = codeForm(code, started.verifier);
      const results = await Promise.all([
        tokenRequest(app, form),
        tokenRequest(app, form),
      ]);
      const ok = results.filter((r) => r.status === 200);
      const failed = results.filter((r) => r.status !== 200);
      expect(ok).toHaveLength(1);
      expect(failed).toHaveLength(1);
      expect(failed[0].body.error).toBe('invalid_grant');
      // RFC 6749 §4.1.2: reuse revokes the grant, so even the winner's
      // token stops working.
      const after = await gql(
        app,
        ok[0].body.access_token,
        `{ accountDownChecks { id } }`,
      );
      expect(after.errors?.[0].extensions?.code).toBe('UNAUTHENTICATED');
    });

    it('concurrent refresh rotation does not mint two independent families', async () => {
      const { tokens } = await connect();
      const form = {
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
      };
      const results = await Promise.all([
        tokenRequest(app, form),
        tokenRequest(app, form),
      ]);
      // The loser of the rotation race is inside the grace window, so it
      // gets a pair from the same grant instead of revoking it.
      for (const r of results) expect(r.status).toBe(200);
      for (const r of results) {
        const ok = await gql(
          app,
          r.body.access_token,
          `{ accountDownChecks { id } }`,
        );
        expect(ok.errors).toBeUndefined();
      }
      // Both pairs belong to the original grant, which stays active.
      const original = await prisma.oAuthToken.findUniqueOrThrow({
        where: { tokenHash: hashToken(tokens.refresh_token) },
        include: { grant: true },
      });
      expect(original.grant.revokedAt).toBeNull();
      const issued = await prisma.oAuthToken.findMany({
        where: {
          tokenHash: {
            in: results.flatMap((r) => [
              hashToken(r.body.access_token),
              hashToken(r.body.refresh_token),
            ]),
          },
        },
      });
      expect(issued).toHaveLength(4);
      for (const t of issued) expect(t.grantId).toBe(original.grantId);
    });

    it('concurrent approvals produce one code', async () => {
      const started = await authorize(app);
      const results = await Promise.all([
        gql(app, sessionA, APPROVE, { id: started.requestId }, started.cookie),
        gql(app, sessionA, APPROVE, { id: started.requestId }, started.cookie),
      ]);
      const ok = results.filter((r) => !r.errors);
      const failed = results.filter((r) => r.errors);
      expect(ok).toHaveLength(1);
      expect(failed).toHaveLength(1);
      expect(failed[0].errors![0].message).toBe(
        'Authorization request expired',
      );
    });
  });
});
