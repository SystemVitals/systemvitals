import { BadRequestException, Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import type { PrismaService } from '../prisma/prisma.service';
import { hashToken } from '../tokens/token.util';
import type { ClientMetadataResolver, OAuthClient } from './client-metadata';
import {
  authorizationErrorUrl,
  bindingCookieName,
  bindingCookieOptions,
  OAuthAuthorizationService,
} from './oauth-authorization.service';
import { OAuthClientError, OAuthRedirectError } from './oauth-errors';

const NOW = new Date('2026-12-18T12:00:00.000Z');
const DAY_MS = 86_400_000;
const ISSUER = 'https://api.systemvitals.link';
const RESOURCE = 'https://mcp.systemvitals.link/mcp';
const APP_URL = 'https://systemvitals.link';
const CLIENT_ID = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const REDIRECT_WITH_QUERY =
  'https://claude.ai/api/mcp/auth_callback?tenant=a%20b';
const STATE = 'state-123';
const CHALLENGE = createHash('sha256')
  .update('v'.repeat(43))
  .digest('base64url');
const EXPIRED = 'Authorization request expired';

const CLIENT: OAuthClient = {
  clientId: CLIENT_ID,
  clientName: 'Claude',
  clientHost: 'claude.ai',
  redirectUris: [REDIRECT, REDIRECT_WITH_QUERY],
};

type Query = Record<string, string | undefined>;

function authorizeQuery(overrides: Query = {}): Query {
  return {
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT,
    state: STATE,
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    scope: 'health:read',
    resource: RESOURCE,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// In-memory stand-in for prisma.oAuthAuthorizationRequest. It interprets the
// where clauses the service uses, so tests assert behavior (a second approve
// fails) rather than call shapes.
// ---------------------------------------------------------------------------

type Row = Record<string, unknown> & { id: string };
type Where = Record<string, unknown>;

interface Range {
  gt?: Date;
  lt?: Date;
  in?: unknown[];
}

function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([key, condition]) => {
    const value = row[key];
    if (condition === null) return value === null || value === undefined;
    if (condition instanceof Date) {
      return value instanceof Date && value.getTime() === condition.getTime();
    }
    if (typeof condition === 'object' && condition !== undefined) {
      const { gt, lt, in: within } = condition as Range;
      if (gt && !(value instanceof Date && value > gt)) return false;
      if (lt && !(value instanceof Date && value < lt)) return false;
      if (within && !within.includes(value)) return false;
      return true;
    }
    return value === condition;
  });
}

function createFakeDb() {
  const rows = new Map<string, Row>();
  const copy = (row: Row): Row => ({ ...row });
  const table = {
    create: jest.fn(({ data }: { data: Row }) => {
      const row: Row = {
        userId: null,
        codeHash: null,
        codeExpiresAt: null,
        decidedAt: null,
        exchangedAt: null,
        grantId: null,
        createdAt: new Date(),
        ...data,
      };
      rows.set(row.id, row);
      return Promise.resolve(copy(row));
    }),
    findFirst: jest.fn(({ where }: { where: Where }) => {
      const found = [...rows.values()].find((row) => matches(row, where));
      return Promise.resolve(found ? copy(found) : null);
    }),
    findUnique: jest.fn(({ where }: { where: { id: string } }) => {
      const found = rows.get(where.id);
      return Promise.resolve(found ? copy(found) : null);
    }),
    findMany: jest.fn(({ where, take }: { where: Where; take?: number }) =>
      Promise.resolve(
        [...rows.values()]
          .filter((row) => matches(row, where))
          .slice(0, take)
          .map(({ id }) => ({ id })),
      ),
    ),
    updateMany: jest.fn(({ where, data }: { where: Where; data: Row }) => {
      let count = 0;
      for (const row of rows.values()) {
        if (matches(row, where)) {
          Object.assign(row, data);
          count += 1;
        }
      }
      return Promise.resolve({ count });
    }),
    deleteMany: jest.fn(({ where }: { where: Where }) => {
      let count = 0;
      for (const row of [...rows.values()]) {
        if (matches(row, where)) {
          rows.delete(row.id);
          count += 1;
        }
      }
      return Promise.resolve({ count });
    }),
  };
  const prisma = {
    oAuthAuthorizationRequest: table,
  } as unknown as PrismaService;
  return { rows, table, prisma };
}

function setup(envOverrides: Record<string, string | undefined> = {}) {
  const env: Record<string, string | undefined> = {
    OAUTH_ISSUER: ISSUER,
    MCP_RESOURCE_URL: RESOURCE,
    APP_URL: `${APP_URL}/`,
    ...envOverrides,
  };
  const config = { get: (key: string) => env[key] } as unknown as ConfigService;
  const resolve = jest.fn((clientId: string) =>
    clientId === CLIENT_ID
      ? Promise.resolve(CLIENT)
      : Promise.reject(new OAuthClientError('unsupported_client')),
  );
  const clients = { resolve } as unknown as ClientMetadataResolver;
  const db = createFakeDb();
  const service = new OAuthAuthorizationService(db.prisma, config, clients);
  return { service, db, resolve };
}

async function startError(
  service: OAuthAuthorizationService,
  query: Query,
): Promise<unknown> {
  try {
    await service.start(query);
  } catch (error) {
    return error;
  }
  throw new Error('start() resolved, expected an error');
}

async function expectExpired(promise: Promise<unknown>): Promise<void> {
  await expect(promise).rejects.toThrow(BadRequestException);
  await expect(promise).rejects.toThrow(EXPIRED);
}

describe('OAuthAuthorizationService', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  describe('start: untrusted client or redirect_uri (error page, never redirect)', () => {
    it('rejects a client the metadata resolver refuses', async () => {
      const { service, db } = setup();

      const error = await startError(
        service,
        authorizeQuery({ client_id: 'https://evil.example/client.json' }),
      );

      expect(error).toBeInstanceOf(OAuthClientError);
      expect(error).not.toBeInstanceOf(OAuthRedirectError);
      expect(db.rows.size).toBe(0);
    });

    it('rejects a redirect_uri that is not in the client document', async () => {
      const { service, db } = setup();

      const error = await startError(
        service,
        authorizeQuery({ redirect_uri: 'https://claude.ai/elsewhere' }),
      );

      expect(error).toBeInstanceOf(OAuthClientError);
      expect((error as OAuthClientError).reason).toBe('invalid_redirect_uri');
      expect(db.rows.size).toBe(0);
    });

    it.each([
      ['client_id', { client_id: undefined }],
      ['redirect_uri', { redirect_uri: undefined }],
    ])('rejects a missing %s', async (_name, overrides: Query) => {
      const { service } = setup();

      const error = await startError(service, authorizeQuery(overrides));

      expect(error).toBeInstanceOf(OAuthClientError);
    });

    it.each(['client_id', 'redirect_uri'])(
      'rejects a repeated %s',
      async (name) => {
        const { service } = setup();
        const query = authorizeQuery();
        const repeated = { ...query, [name]: [query[name], query[name]] };

        const error = await startError(service, repeated as unknown as Query);

        expect(error).toBeInstanceOf(OAuthClientError);
      },
    );
  });

  describe('start: invalid request from a trusted client (redirect with error)', () => {
    it.each<[string, Query, string, string | undefined]>([
      ['a missing state', { state: undefined }, 'invalid_request', undefined],
      ['an empty state', { state: '' }, 'invalid_request', undefined],
      [
        'response_type=token',
        { response_type: 'token' },
        'unsupported_response_type',
        STATE,
      ],
      [
        'a missing response_type',
        { response_type: undefined },
        'invalid_request',
        STATE,
      ],
      [
        'a missing code_challenge',
        { code_challenge: undefined },
        'invalid_request',
        STATE,
      ],
      [
        'code_challenge_method=plain',
        { code_challenge_method: 'plain' },
        'invalid_request',
        STATE,
      ],
      [
        'a missing code_challenge_method',
        { code_challenge_method: undefined },
        'invalid_request',
        STATE,
      ],
      [
        'a malformed S256 code_challenge',
        { code_challenge: 'too-short' },
        'invalid_request',
        STATE,
      ],
      ['scope=admin', { scope: 'admin' }, 'invalid_scope', STATE],
      [
        'an extra unsupported scope',
        { scope: 'health:read admin' },
        'invalid_scope',
        STATE,
      ],
      [
        'resource=https://evil.example/mcp',
        { resource: 'https://evil.example/mcp' },
        'invalid_target',
        STATE,
      ],
      [
        'a resource on another path',
        { resource: 'https://mcp.systemvitals.link/other' },
        'invalid_target',
        STATE,
      ],
      [
        'a resource with a query',
        { resource: `${RESOURCE}?tenant=1` },
        'invalid_target',
        STATE,
      ],
      [
        'a plain-http resource',
        { resource: 'http://mcp.systemvitals.link/mcp' },
        'invalid_target',
        STATE,
      ],
      [
        'a resource that is not a URL',
        { resource: 'mcp' },
        'invalid_target',
        STATE,
      ],
    ])(
      'redirects %s back to the client as %s',
      async (_case, overrides, errorCode, state) => {
        const { service, db } = setup();

        const error = await startError(service, authorizeQuery(overrides));

        expect(error).toBeInstanceOf(OAuthRedirectError);
        expect(error).toMatchObject({
          redirectUri: REDIRECT,
          error: errorCode,
          state,
        });
        expect(db.rows.size).toBe(0);
      },
    );

    it('rejects a repeated parameter as invalid_request', async () => {
      const { service } = setup();
      const query = {
        ...authorizeQuery(),
        scope: ['health:read', 'health:read'],
      };

      const error = await startError(service, query as unknown as Query);

      expect(error).toBeInstanceOf(OAuthRedirectError);
      expect(error).toMatchObject({ error: 'invalid_request', state: STATE });
    });
  });

  describe('start: accepted requests', () => {
    it.each([
      ['the canonical URL', RESOURCE],
      ['its origin', 'https://mcp.systemvitals.link'],
      ['its origin with a slash', 'https://mcp.systemvitals.link/'],
      ['a trailing slash', 'https://mcp.systemvitals.link/mcp/'],
      ['absence', undefined],
    ])(
      'resource accepts origin, trailing slash and absent: %s',
      async (_case, resource) => {
        const { service, db } = setup();

        const { requestId } = await service.start(authorizeQuery({ resource }));

        expect(db.rows.get(requestId)?.resource).toBe(RESOURCE);
      },
    );

    it.each([
      ['missing', undefined],
      ['empty', ''],
      ['health:read', 'health:read'],
    ])('stores health:read when the scope is %s', async (_case, scope) => {
      const { service, db } = setup();

      const { requestId } = await service.start(authorizeQuery({ scope }));

      expect(db.rows.get(requestId)?.scope).toBe('health:read');
    });

    it('stores the pending request with a hashed binding secret and a 600 s TTL', async () => {
      const { service, db } = setup();

      const result = await service.start(
        authorizeQuery({ redirect_uri: REDIRECT_WITH_QUERY }),
      );

      expect(result.requestId).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(result.bindingSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(result.consentUrl).toBe(
        `${APP_URL}/oauth/consent?request=${result.requestId}`,
      );
      expect(db.rows.get(result.requestId)).toMatchObject({
        id: result.requestId,
        bindingHash: hashToken(result.bindingSecret),
        clientId: CLIENT_ID,
        clientName: 'Claude',
        clientHost: 'claude.ai',
        redirectUri: REDIRECT_WITH_QUERY,
        state: STATE,
        codeChallenge: CHALLENGE,
        scope: 'health:read',
        resource: RESOURCE,
        expiresAt: new Date(NOW.getTime() + 600_000),
        userId: null,
        decidedAt: null,
        codeHash: null,
      });
      expect(JSON.stringify([...db.rows.values()])).not.toContain(
        result.bindingSecret,
      );
    });

    it('issues a fresh id and binding secret for every request', async () => {
      const { service } = setup();

      const first = await service.start(authorizeQuery());
      const second = await service.start(authorizeQuery());

      expect(second.requestId).not.toBe(first.requestId);
      expect(second.bindingSecret).not.toBe(first.bindingSecret);
    });
  });

  describe('start: pruning', () => {
    function seed(
      db: ReturnType<typeof createFakeDb>,
      id: string,
      expiresAt: Date,
    ) {
      db.rows.set(id, { id, expiresAt, decidedAt: null });
    }

    it('deletes at most 500 requests that expired more than one day ago', async () => {
      const { service, db } = setup();
      const stale = new Date(NOW.getTime() - DAY_MS - 60_000);
      for (let i = 0; i < 502; i++) seed(db, `stale-${i}`, stale);
      seed(db, 'recent', new Date(NOW.getTime() - DAY_MS + 60_000));

      const { requestId } = await service.start(authorizeQuery());

      const ids = [...db.rows.keys()];
      expect(ids.filter((id) => id.startsWith('stale-'))).toHaveLength(2);
      expect(ids).toEqual(expect.arrayContaining(['recent', requestId]));
    });

    it('still starts the request when pruning fails', async () => {
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      const { service, db } = setup();
      db.table.findMany.mockRejectedValueOnce(new Error('lock timeout'));

      const { requestId } = await service.start(authorizeQuery());

      expect(db.rows.has(requestId)).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        'Pruning expired OAuth authorization requests failed',
      );
      warn.mockRestore();
    });
  });

  describe('describe', () => {
    it('returns only the consent fields for a pending, browser-bound request', async () => {
      const { service } = setup();
      const { requestId, bindingSecret } =
        await service.start(authorizeQuery());

      await expect(
        service.describe('user-1', requestId, bindingSecret),
      ).resolves.toEqual({
        id: requestId,
        clientName: 'Claude',
        clientHost: 'claude.ai',
        scope: 'health:read',
        expiresAt: new Date(NOW.getTime() + 600_000),
      });
    });

    it('treats a wrong, missing or foreign binding secret as expired', async () => {
      const { service } = setup();
      const first = await service.start(authorizeQuery());
      const second = await service.start(authorizeQuery());

      await expectExpired(service.describe('user-1', first.requestId, 'wrong'));
      await expectExpired(
        service.describe('user-1', first.requestId, undefined),
      );
      await expectExpired(service.describe('user-1', first.requestId, ''));
      await expectExpired(
        service.describe('user-1', first.requestId, second.bindingSecret),
      );
    });

    it('treats unknown, expired and decided requests as expired', async () => {
      const { service } = setup();
      const pending = await service.start(authorizeQuery());
      const decided = await service.start(authorizeQuery());
      await service.deny('user-1', decided.requestId, decided.bindingSecret);

      await expectExpired(
        service.describe('user-1', 'unknown', pending.bindingSecret),
      );
      await expectExpired(
        service.describe('user-1', decided.requestId, decided.bindingSecret),
      );
      jest.setSystemTime(NOW.getTime() + 600_000);
      await expectExpired(
        service.describe('user-1', pending.requestId, pending.bindingSecret),
      );
    });
  });

  describe('approve', () => {
    it('binds the user, mints a 60 s code and redirects with code, state and iss', async () => {
      const { service, db } = setup();
      const { requestId, bindingSecret } =
        await service.start(authorizeQuery());
      jest.setSystemTime(NOW.getTime() + 5_000);

      const redirectUrl = await service.approve(
        'user-1',
        requestId,
        bindingSecret,
      );

      const url = new URL(redirectUrl);
      expect(`${url.origin}${url.pathname}`).toBe(REDIRECT);
      expect([...url.searchParams.keys()]).toEqual(['code', 'state', 'iss']);
      const code = url.searchParams.get('code')!;
      expect(code).toMatch(/^svc_[A-Za-z0-9_-]{43}$/);
      expect(url.searchParams.get('state')).toBe(STATE);
      expect(url.searchParams.get('iss')).toBe(ISSUER);
      expect(db.rows.get(requestId)).toMatchObject({
        userId: 'user-1',
        decidedAt: new Date(NOW.getTime() + 5_000),
        codeHash: hashToken(code),
        codeExpiresAt: new Date(NOW.getTime() + 65_000),
      });
      expect(JSON.stringify([...db.rows.values()])).not.toContain(code);
    });

    it('preserves an existing query on redirect_uri and encodes state', async () => {
      const { service } = setup();
      const { requestId, bindingSecret } = await service.start(
        authorizeQuery({ redirect_uri: REDIRECT_WITH_QUERY, state: 'a b&c=d' }),
      );

      const redirectUrl = await service.approve(
        'user-1',
        requestId,
        bindingSecret,
      );

      expect(redirectUrl.startsWith(`${REDIRECT_WITH_QUERY}&code=svc_`)).toBe(
        true,
      );
      const url = new URL(redirectUrl);
      expect(url.searchParams.get('tenant')).toBe('a b');
      expect(url.searchParams.get('state')).toBe('a b&c=d');
      expect(url.searchParams.get('iss')).toBe(ISSUER);
    });

    it('claims the request with a conditional update', async () => {
      const { service, db } = setup();
      const { requestId, bindingSecret } =
        await service.start(authorizeQuery());

      await service.approve('user-1', requestId, bindingSecret);

      expect(db.table.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: requestId,
            bindingHash: hashToken(bindingSecret),
            decidedAt: null,
            expiresAt: { gt: NOW },
          }) as unknown,
        }),
      );
    });

    it('a second approve throws Authorization request expired', async () => {
      const { service, db } = setup();
      const { requestId, bindingSecret } =
        await service.start(authorizeQuery());
      await service.approve('user-1', requestId, bindingSecret);
      const codeHash = db.rows.get(requestId)?.codeHash;

      await expectExpired(service.approve('user-2', requestId, bindingSecret));
      expect(db.rows.get(requestId)).toMatchObject({
        userId: 'user-1',
        codeHash,
      });
    });

    it('lets only one of two concurrent approvals win', async () => {
      const { service } = setup();
      const { requestId, bindingSecret } =
        await service.start(authorizeQuery());

      const results = await Promise.allSettled([
        service.approve('user-1', requestId, bindingSecret),
        service.approve('user-1', requestId, bindingSecret),
      ]);

      expect(results.map(({ status }) => status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
    });

    it('rejects a wrong or missing binding secret without deciding', async () => {
      const { service, db } = setup();
      const { requestId, bindingSecret } =
        await service.start(authorizeQuery());

      await expectExpired(service.approve('user-1', requestId, 'wrong'));
      await expectExpired(service.approve('user-1', requestId, undefined));
      expect(db.rows.get(requestId)).toMatchObject({
        decidedAt: null,
        userId: null,
        codeHash: null,
      });
      await expect(
        service.approve('user-1', requestId, bindingSecret),
      ).resolves.toContain('code=svc_');
    });

    it('rejects an expired request', async () => {
      const { service } = setup();
      const { requestId, bindingSecret } =
        await service.start(authorizeQuery());
      jest.setSystemTime(NOW.getTime() + 600_000);

      await expectExpired(service.approve('user-1', requestId, bindingSecret));
    });
  });

  describe('deny', () => {
    it('decides the request and redirects with access_denied, state and iss', async () => {
      const { service, db } = setup();
      const { requestId, bindingSecret } =
        await service.start(authorizeQuery());

      const redirectUrl = await service.deny(
        'user-1',
        requestId,
        bindingSecret,
      );

      expect(redirectUrl).toBe(
        `${REDIRECT}?error=access_denied&state=${STATE}&iss=${encodeURIComponent(ISSUER)}`,
      );
      expect(db.rows.get(requestId)).toMatchObject({
        decidedAt: NOW,
        codeHash: null,
      });
      await expectExpired(service.approve('user-1', requestId, bindingSecret));
    });

    it('rejects a wrong binding secret', async () => {
      const { service } = setup();
      const { requestId } = await service.start(authorizeQuery());

      await expectExpired(service.deny('user-1', requestId, 'wrong'));
    });
  });

  it('treats consent operations as expired while OAuth is disabled', async () => {
    const { service } = setup();
    const { requestId, bindingSecret } = await service.start(authorizeQuery());
    const disabled = setup({ MCP_RESOURCE_URL: undefined });

    await expectExpired(
      disabled.service.approve('user-1', requestId, bindingSecret),
    );
  });
});

describe('authorizationErrorUrl', () => {
  it('adds error, description, state and iss after an existing query', () => {
    const error = new OAuthRedirectError({
      redirectUri: REDIRECT_WITH_QUERY,
      error: 'invalid_scope',
      description: 'Unsupported scope',
      state: STATE,
    });

    expect(authorizationErrorUrl(error, ISSUER)).toBe(
      `${REDIRECT_WITH_QUERY}&error=invalid_scope&error_description=Unsupported+scope&state=${STATE}&iss=${encodeURIComponent(ISSUER)}`,
    );
  });

  it('omits state when the request had none', () => {
    const error = new OAuthRedirectError({
      redirectUri: REDIRECT,
      error: 'invalid_request',
    });

    expect(authorizationErrorUrl(error, ISSUER)).toBe(
      `${REDIRECT}?error=invalid_request&iss=${encodeURIComponent(ISSUER)}`,
    );
  });
});

describe('binding cookie', () => {
  it('is named after the request', () => {
    expect(bindingCookieName('abc_-1')).toBe('sv_oauth_abc_-1');
  });

  it('is HttpOnly, SameSite=Lax, Path=/, Max-Age=600 and Secure', () => {
    expect(bindingCookieOptions(ISSUER)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 600,
    });
  });

  it.each([
    'http://localhost:8888',
    'http://localhost',
    'http://127.0.0.1:8888',
  ])('is not Secure for a loopback http issuer (%s)', (issuer) => {
    expect(bindingCookieOptions(issuer).secure).toBe(false);
  });

  it('stays Secure for any other issuer', () => {
    expect(bindingCookieOptions('http://api.example.com').secure).toBe(true);
    expect(bindingCookieOptions('https://localhost:8888').secure).toBe(true);
  });
});
