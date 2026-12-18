import { Logger, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import type { PrismaService } from '../prisma/prisma.service';
import { hashToken } from '../tokens/token.util';
import { OAuthTokenError } from './oauth-errors';
import { OAuthTokenService, type TokenResponse } from './oauth-token.service';

const NOW = new Date('2026-12-18T12:00:00.000Z');
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const ISSUER = 'https://api.systemvitals.link';
const RESOURCE = 'https://mcp.systemvitals.link/mcp';
const CLIENT_ID = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const CODE = 'svc_the-authorization-code';
const VERIFIER = 'v'.repeat(43);
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');

type Form = Record<string, string | undefined>;

// ---------------------------------------------------------------------------
// In-memory stand-in for the three OAuth tables. It interprets the where
// clauses the service uses and serializes transactions (rolling back on a
// throw), so tests assert behavior rather than call shapes.
// ---------------------------------------------------------------------------

type Row = Record<string, unknown> & { id: string };
type Where = Record<string, unknown>;

interface Range {
  gt?: Date;
  lte?: Date;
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
      const { gt, lte, in: within } = condition as Range;
      if (gt && !(value instanceof Date && value > gt)) return false;
      if (lte && !(value instanceof Date && value <= lte)) return false;
      if (within && !within.includes(value)) return false;
      return true;
    }
    return value === condition;
  });
}

function createTable(prefix: string, defaults: () => Record<string, unknown>) {
  let rows = new Map<string, Row>();
  let sequence = 0;
  const copy = (row: Row): Row => ({ ...row });
  const insert = (data: Record<string, unknown>): Row => {
    sequence += 1;
    const row: Row = {
      id: `${prefix}-${sequence}`,
      createdAt: new Date(),
      ...defaults(),
      ...data,
    };
    rows.set(row.id, row);
    return row;
  };
  const find = (where: Where) =>
    [...rows.values()].find((row) => matches(row, where));
  return {
    rows: () => [...rows.values()].map(copy),
    get: (id: string) => {
      const row = rows.get(id);
      return row ? copy(row) : undefined;
    },
    snapshot: () => new Map([...rows].map(([id, row]) => [id, copy(row)])),
    restore: (saved: Map<string, Row>) => {
      rows = saved;
    },
    insert,
    find,
    api: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve(copy(insert(data))),
      ),
      createMany: jest.fn(({ data }: { data: Record<string, unknown>[] }) => {
        data.forEach(insert);
        return Promise.resolve({ count: data.length });
      }),
      findUnique: jest.fn(({ where }: { where: Where }) => {
        const found = find(where);
        return Promise.resolve(found ? copy(found) : null);
      }),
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
    },
  };
}

function createFakeDb() {
  const requests = createTable('req', () => ({
    userId: null,
    codeHash: null,
    codeExpiresAt: null,
    decidedAt: null,
    exchangedAt: null,
    grantId: null,
  }));
  const grants = createTable('grant', () => ({
    lastUsedAt: null,
    revokedAt: null,
  }));
  const tokens = createTable('token', () => ({
    rotatedAt: null,
    replacedById: null,
  }));
  const users = createTable('user', () => ({ suspendedAt: null }));
  users.insert({ id: 'user-1' });
  const tables = [requests, grants, tokens, users];
  const userOf = (id: unknown) =>
    typeof id === 'string' ? (users.get(id) ?? null) : null;

  const client: Record<string, unknown> = {
    oAuthAuthorizationRequest: {
      ...requests.api,
      // Supports `include: { user: … }`.
      findUnique: jest.fn(
        ({
          where,
          include,
        }: {
          where: Where;
          include?: { user?: unknown };
        }) => {
          const found = requests.find(where);
          if (!found) return Promise.resolve(null);
          const row: Row = { ...found };
          if (include?.user) row.user = userOf(found.userId);
          return Promise.resolve(row);
        },
      ),
    },
    oAuthGrant: grants.api,
    oAuthToken: {
      ...tokens.api,
      // Supports `include: { grant: true }` and `{ grant: { include: { user } } }`.
      findUnique: jest.fn(
        ({
          where,
          include,
        }: {
          where: Where;
          include?: { grant?: true | { include?: { user?: unknown } } };
        }) => {
          const found = tokens.find(where);
          if (!found) return Promise.resolve(null);
          const row: Row = { ...found };
          if (include?.grant) {
            const grant = grants.get(found.grantId as string);
            if (
              grant &&
              include.grant !== true &&
              include.grant.include?.user
            ) {
              grant.user = userOf(grant.userId);
            }
            row.grant = grant;
          }
          return Promise.resolve(row);
        },
      ),
    },
  };

  // Transactions run one at a time, like rows locked until commit.
  let queue: Promise<unknown> = Promise.resolve();
  client.$transaction = jest.fn(
    (work: (tx: unknown) => Promise<unknown>): Promise<unknown> => {
      const run = queue.then(async () => {
        const saved = tables.map((table) => table.snapshot());
        try {
          return await work(client);
        } catch (error) {
          tables.forEach((table, index) => table.restore(saved[index]));
          throw error;
        }
      });
      queue = run.catch(() => undefined);
      return run;
    },
  );

  return {
    requests,
    grants,
    tokens,
    users,
    prisma: client as unknown as PrismaService,
  };
}

type FakeDb = ReturnType<typeof createFakeDb>;

/** An approved request whose code `CODE` was minted at NOW. */
function seedApprovedRequest(db: FakeDb, overrides: Partial<Row> = {}): Row {
  return db.requests.insert({
    id: 'request-1',
    bindingHash: hashToken('binding'),
    clientId: CLIENT_ID,
    clientName: 'Claude',
    clientHost: 'claude.ai',
    redirectUri: REDIRECT,
    state: 'state-1',
    codeChallenge: CHALLENGE,
    scope: 'health:read',
    resource: RESOURCE,
    expiresAt: new Date(NOW.getTime() + 600_000),
    userId: 'user-1',
    codeHash: hashToken(CODE),
    codeExpiresAt: new Date(NOW.getTime() + 60_000),
    decidedAt: NOW,
    ...overrides,
  });
}

function setup(envOverrides: Record<string, string | undefined> = {}) {
  const env: Record<string, string | undefined> = {
    OAUTH_ISSUER: ISSUER,
    MCP_RESOURCE_URL: RESOURCE,
    ...envOverrides,
  };
  const config = { get: (key: string) => env[key] } as unknown as ConfigService;
  const db = createFakeDb();
  seedApprovedRequest(db);
  const service = new OAuthTokenService(db.prisma, config);
  return { service, db };
}

function codeForm(overrides: Form = {}): Form {
  return {
    grant_type: 'authorization_code',
    code: CODE,
    code_verifier: VERIFIER,
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT,
    resource: RESOURCE,
    ...overrides,
  };
}

function refreshForm(refreshToken: string, overrides: Form = {}): Form {
  return {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: CLIENT_ID,
    resource: RESOURCE,
    ...overrides,
  };
}

function advance(ms: number): Date {
  const now = new Date(Date.now() + ms);
  jest.setSystemTime(now);
  return now;
}

async function tokenError(promise: Promise<unknown>): Promise<OAuthTokenError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(OAuthTokenError);
    return error as OAuthTokenError;
  }
  throw new Error('expected an OAuthTokenError');
}

async function expectInvalidGrant(promise: Promise<unknown>): Promise<void> {
  const error = await tokenError(promise);
  expect([error.status, error.error]).toEqual([400, 'invalid_grant']);
}

function tokenRow(db: FakeDb, plaintext: string): Row | undefined {
  return db.tokens.find({ tokenHash: hashToken(plaintext) });
}

describe('OAuthTokenService', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('exchange: authorization_code', () => {
    it('issues an access and refresh pair once for a matching verifier, client and redirect', async () => {
      const { service, db } = setup();

      const response = await service.exchange(codeForm());

      expect(response).toEqual({
        access_token: expect.stringMatching(
          /^svo_[A-Za-z0-9_-]{43}$/,
        ) as string,
        token_type: 'Bearer',
        expires_in: 3600,
        refresh_token: expect.stringMatching(
          /^svr_[A-Za-z0-9_-]{43}$/,
        ) as string,
        scope: 'health:read',
      });

      const [grant] = db.grants.rows();
      expect(db.grants.rows()).toHaveLength(1);
      expect(grant).toMatchObject({
        userId: 'user-1',
        clientId: CLIENT_ID,
        clientName: 'Claude',
        clientHost: 'claude.ai',
        scope: 'health:read',
        resource: RESOURCE,
        revokedAt: null,
      });

      expect(tokenRow(db, response.access_token)).toMatchObject({
        grantId: grant.id,
        kind: 'ACCESS',
        expiresAt: new Date(NOW.getTime() + HOUR_MS),
      });
      expect(tokenRow(db, response.refresh_token)).toMatchObject({
        grantId: grant.id,
        kind: 'REFRESH',
        expiresAt: new Date(NOW.getTime() + 30 * DAY_MS),
        rotatedAt: null,
      });
      expect(db.tokens.rows()).toHaveLength(2);

      expect(db.requests.get('request-1')).toMatchObject({
        exchangedAt: NOW,
        grantId: grant.id,
      });
    });

    it('stores only hashes of the issued tokens', async () => {
      const { service, db } = setup();

      const response = await service.exchange(codeForm());

      const stored = JSON.stringify([db.tokens.rows(), db.grants.rows()]);
      expect(stored).not.toContain(response.access_token);
      expect(stored).not.toContain(response.refresh_token);
    });

    it.each([
      ['absent', undefined],
      ['the origin', 'https://mcp.systemvitals.link'],
      ['a trailing slash', `${RESOURCE}/`],
    ])('accepts a resource sent as %s', async (_name, resource) => {
      const { service, db } = setup();

      await service.exchange(codeForm({ resource }));

      expect(db.grants.rows()[0].resource).toBe(RESOURCE);
    });

    it.each<[string, Form, number]>([
      ['a wrong verifier', { code_verifier: 'w'.repeat(43) }, 0],
      ['an expired code (61 s)', {}, 61_000],
      ['a mismatched redirect_uri', { redirect_uri: `${REDIRECT}2` }, 0],
      [
        'a mismatched client_id',
        { client_id: 'https://chatgpt.com/oauth/client.json' },
        0,
      ],
      [
        'a mismatched resource',
        { resource: 'https://mcp.other.example/mcp' },
        0,
      ],
      ['an unknown code', { code: 'svc_unknown' }, 0],
    ])('rejects %s with invalid_grant', async (_name, overrides, delayMs) => {
      const { service, db } = setup();
      advance(delayMs);

      await expectInvalidGrant(service.exchange(codeForm(overrides)));

      expect(db.grants.rows()).toHaveLength(0);
      expect(db.tokens.rows()).toHaveLength(0);
      expect(db.requests.get('request-1')).toMatchObject({
        exchangedAt: null,
        grantId: null,
      });
    });

    it('accepts the code until it expires (60 s)', async () => {
      const { service } = setup();
      advance(59_999);

      await expect(service.exchange(codeForm())).resolves.toBeDefined();
    });

    it('code reuse revokes the grant', async () => {
      const { service, db } = setup();
      const first = await service.exchange(codeForm());
      const revokedAt = advance(5_000);

      await expectInvalidGrant(service.exchange(codeForm()));

      expect(db.grants.rows()).toHaveLength(1);
      expect(db.grants.rows()[0].revokedAt).toEqual(revokedAt);
      await expectInvalidGrant(
        service.exchange(refreshForm(first.refresh_token)),
      );
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('authorization code reused'),
      );
    });

    it('rejects the code of a suspended user with invalid_grant', async () => {
      const { service, db } = setup();
      db.users.restore(
        new Map([['user-1', { id: 'user-1', suspendedAt: NOW }]]),
      );

      await expectInvalidGrant(service.exchange(codeForm()));

      expect(db.grants.rows()).toHaveLength(0);
      expect(db.tokens.rows()).toHaveLength(0);
      expect(db.requests.get('request-1')).toMatchObject({
        exchangedAt: null,
        grantId: null,
      });
    });

    it('lets exactly one of two concurrent redemptions succeed, and revokes its grant', async () => {
      const { service, db } = setup();

      const results = await Promise.allSettled([
        service.exchange(codeForm()),
        service.exchange(codeForm()),
      ]);

      expect(results.map(({ status }) => status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      const rejected = results.find(
        (result): result is PromiseRejectedResult =>
          result.status === 'rejected',
      );
      expect(rejected?.reason).toMatchObject({ error: 'invalid_grant' });
      expect(db.grants.rows()).toHaveLength(1);
      expect(db.grants.rows()[0].revokedAt).toEqual(NOW);
      expect(db.tokens.rows()).toHaveLength(2);
    });

    it('does not revoke the grant when a reused code comes with a wrong verifier', async () => {
      const { service, db } = setup();
      await service.exchange(codeForm());

      await expectInvalidGrant(
        service.exchange(codeForm({ code_verifier: 'w'.repeat(43) })),
      );

      expect(db.grants.rows()[0].revokedAt).toBeNull();
    });

    it.each(['code', 'code_verifier', 'redirect_uri'])(
      'rejects a missing %s with invalid_request',
      async (name) => {
        const { service } = setup();

        const error = await tokenError(
          service.exchange(codeForm({ [name]: undefined })),
        );

        expect([error.status, error.error]).toEqual([400, 'invalid_request']);
      },
    );

    it('rejects a missing client_id with invalid_client (401)', async () => {
      const { service } = setup();

      const error = await tokenError(
        service.exchange(codeForm({ client_id: undefined })),
      );

      expect([error.status, error.error]).toEqual([401, 'invalid_client']);
    });

    it('rejects a repeated parameter with invalid_request', async () => {
      const { service, db } = setup();
      const form = { ...codeForm(), code: [CODE, CODE] } as unknown as Form;

      const error = await tokenError(service.exchange(form));

      expect(error.error).toBe('invalid_request');
      expect(db.grants.rows()).toHaveLength(0);
    });
  });

  describe('exchange: refresh_token', () => {
    async function connected() {
      const context = setup();
      const pair = await context.service.exchange(codeForm());
      const grantId = context.db.grants.rows()[0].id;
      return { ...context, pair, grantId };
    }

    it('rotates the refresh token and returns a new pair', async () => {
      const { service, db, pair, grantId } = await connected();
      const now = advance(HOUR_MS);

      const next = await service.exchange(refreshForm(pair.refresh_token));

      expect(next).toEqual({
        access_token: expect.stringMatching(/^svo_/) as string,
        token_type: 'Bearer',
        expires_in: 3600,
        refresh_token: expect.stringMatching(/^svr_/) as string,
        scope: 'health:read',
      });
      expect(next.access_token).not.toBe(pair.access_token);
      expect(next.refresh_token).not.toBe(pair.refresh_token);

      const newRefresh = tokenRow(db, next.refresh_token);
      expect(newRefresh).toMatchObject({
        grantId,
        kind: 'REFRESH',
        expiresAt: new Date(now.getTime() + 30 * DAY_MS),
        rotatedAt: null,
      });
      expect(tokenRow(db, pair.refresh_token)).toMatchObject({
        rotatedAt: now,
        replacedById: newRefresh?.id,
      });
      expect(tokenRow(db, next.access_token)).toMatchObject({
        grantId,
        kind: 'ACCESS',
        expiresAt: new Date(now.getTime() + HOUR_MS),
      });
    });

    it('deletes expired tokens of the grant, and only of that grant', async () => {
      const { service, db, pair, grantId } = await connected();
      const otherExpired = db.tokens.insert({
        grantId: 'grant-other',
        kind: 'ACCESS',
        tokenHash: hashToken('svo_other'),
        expiresAt: NOW,
      });
      advance(HOUR_MS + 1_000);

      await service.exchange(refreshForm(pair.refresh_token));

      expect(tokenRow(db, pair.access_token)).toBeUndefined();
      expect(tokenRow(db, pair.refresh_token)).toBeDefined();
      expect(db.tokens.get(otherExpired.id)).toBeDefined();
      expect(
        db.tokens.rows().filter((row) => row.grantId === grantId),
      ).toHaveLength(3);
    });

    it('keeps using the rotated token chain', async () => {
      const { service, pair } = await connected();
      advance(HOUR_MS);
      const second = await service.exchange(refreshForm(pair.refresh_token));
      advance(HOUR_MS);

      await expect(
        service.exchange(refreshForm(second.refresh_token)),
      ).resolves.toMatchObject({ token_type: 'Bearer' });
    });

    it('refresh reuse within 10 s is a benign race', async () => {
      const { service, db, pair, grantId } = await connected();
      advance(HOUR_MS);
      const first = await service.exchange(refreshForm(pair.refresh_token));
      advance(5_000);

      const again = await service.exchange(refreshForm(pair.refresh_token));

      expect(again).toMatchObject({
        token_type: 'Bearer',
        access_token: expect.stringMatching(/^svo_/) as string,
        refresh_token: expect.stringMatching(/^svr_/) as string,
      });
      expect(again.refresh_token).not.toBe(first.refresh_token);
      expect(tokenRow(db, again.refresh_token)?.grantId).toBe(grantId);
      expect(db.grants.get(grantId)?.revokedAt).toBeNull();
      // The token the first response carried stays valid.
      await expect(
        service.exchange(refreshForm(first.refresh_token)),
      ).resolves.toBeDefined();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        `OAuth refresh token reused within the 10 s grace period; issued a new pair for grant ${grantId}`,
      );
      expect(JSON.stringify(warn.mock.calls)).not.toContain(pair.refresh_token);
    });

    it('does not log a normal rotation', async () => {
      const { service, pair } = await connected();
      advance(HOUR_MS);

      await service.exchange(refreshForm(pair.refresh_token));

      expect(warn).not.toHaveBeenCalled();
    });

    it('refresh reuse after 10 s revokes the grant', async () => {
      const { service, db, pair, grantId } = await connected();
      advance(HOUR_MS);
      const first = await service.exchange(refreshForm(pair.refresh_token));
      const revokedAt = advance(11_000);

      await expectInvalidGrant(
        service.exchange(refreshForm(pair.refresh_token)),
      );

      expect(db.grants.get(grantId)?.revokedAt).toEqual(revokedAt);
      await expectInvalidGrant(
        service.exchange(refreshForm(first.refresh_token)),
      );
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('refresh token reused'),
      );
    });

    it('answers two concurrent refreshes with the same token without revoking', async () => {
      const { service, db, pair, grantId } = await connected();
      advance(HOUR_MS);

      const [a, b] = await Promise.all([
        service.exchange(refreshForm(pair.refresh_token)),
        service.exchange(refreshForm(pair.refresh_token)),
      ]);

      expect(a.refresh_token).not.toBe(b.refresh_token);
      expect(db.grants.get(grantId)?.revokedAt).toBeNull();
    });

    it('rejects a refresh token of a revoked grant', async () => {
      const { service, db, pair, grantId } = await connected();
      await db.prisma.oAuthGrant.updateMany({
        where: { id: grantId },
        data: { revokedAt: NOW },
      });

      await expectInvalidGrant(
        service.exchange(refreshForm(pair.refresh_token)),
      );
    });

    it('rejects a refresh token of a suspended user', async () => {
      const { service, db, pair } = await connected();
      const issued = db.tokens.rows().length;
      db.users.restore(
        new Map([['user-1', { id: 'user-1', suspendedAt: NOW }]]),
      );
      advance(HOUR_MS);

      await expectInvalidGrant(
        service.exchange(refreshForm(pair.refresh_token)),
      );

      expect(db.tokens.rows()).toHaveLength(issued);
      expect(tokenRow(db, pair.refresh_token)?.rotatedAt).toBeNull();
    });

    it('rejects an expired refresh token (30 days idle)', async () => {
      const { service, pair } = await connected();
      advance(30 * DAY_MS);

      await expectInvalidGrant(
        service.exchange(refreshForm(pair.refresh_token)),
      );
    });

    it.each<[string, (pair: TokenResponse) => Form]>([
      ['an unknown refresh token', () => refreshForm('svr_unknown')],
      ['an access token', (pair) => refreshForm(pair.access_token)],
      [
        'a mismatched client_id',
        (pair) =>
          refreshForm(pair.refresh_token, {
            client_id: 'https://chatgpt.com/oauth/client.json',
          }),
      ],
      [
        'a mismatched resource',
        (pair) =>
          refreshForm(pair.refresh_token, {
            resource: 'https://mcp.other.example/mcp',
          }),
      ],
    ])('rejects %s with invalid_grant', async (_name, form) => {
      const { service, db, pair, grantId } = await connected();

      await expectInvalidGrant(service.exchange(form(pair)));

      expect(tokenRow(db, pair.refresh_token)?.rotatedAt).toBeNull();
      expect(db.grants.get(grantId)?.revokedAt).toBeNull();
    });

    it('accepts a refresh without client_id or resource', async () => {
      const { service, pair } = await connected();

      await expect(
        service.exchange({
          grant_type: 'refresh_token',
          refresh_token: pair.refresh_token,
        }),
      ).resolves.toMatchObject({ token_type: 'Bearer' });
    });

    it('rejects a missing refresh_token with invalid_request', async () => {
      const { service } = setup();

      const error = await tokenError(
        service.exchange({ grant_type: 'refresh_token' }),
      );

      expect([error.status, error.error]).toEqual([400, 'invalid_request']);
    });
  });

  describe('exchange: grant_type', () => {
    it('rejects an unknown grant_type with unsupported_grant_type', async () => {
      const { service } = setup();

      const error = await tokenError(
        service.exchange({ grant_type: 'client_credentials' }),
      );

      expect([error.status, error.error]).toEqual([
        400,
        'unsupported_grant_type',
      ]);
    });

    it('rejects a missing grant_type with invalid_request', async () => {
      const { service } = setup();

      const error = await tokenError(service.exchange({}));

      expect([error.status, error.error]).toEqual([400, 'invalid_request']);
    });

    it('is not found while OAuth is disabled', async () => {
      const { service } = setup({ MCP_RESOURCE_URL: undefined });

      await expect(service.exchange(codeForm())).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('revoke', () => {
    it.each<[string, (pair: TokenResponse) => string]>([
      ['an access token', (pair) => pair.access_token],
      ['a refresh token', (pair) => pair.refresh_token],
    ])('revokes the grant behind %s', async (_name, pick) => {
      const { service, db } = setup();
      const pair = await service.exchange(codeForm());
      const revokedAt = advance(1_000);

      await service.revoke(pick(pair));

      expect(db.grants.rows()[0].revokedAt).toEqual(revokedAt);
      await expectInvalidGrant(
        service.exchange(refreshForm(pair.refresh_token)),
      );
    });

    it('keeps the first revocation time', async () => {
      const { service, db } = setup();
      const pair = await service.exchange(codeForm());
      await service.revoke(pair.access_token);
      advance(1_000);

      await service.revoke(pair.refresh_token);

      expect(db.grants.rows()[0].revokedAt).toEqual(NOW);
    });

    it.each(['svo_unknown', 'not-a-token', ''])(
      'returns normally for an unknown token (%p)',
      async (token) => {
        const { service, db } = setup();
        await service.exchange(codeForm());

        await expect(service.revoke(token)).resolves.toBeUndefined();

        expect(db.grants.rows()[0].revokedAt).toBeNull();
      },
    );
  });
});
