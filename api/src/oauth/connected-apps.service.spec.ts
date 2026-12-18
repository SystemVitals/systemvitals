import type { PrismaService } from '../prisma/prisma.service';
import { ConnectedAppsService } from './connected-apps.service';

const NOW = new Date('2026-12-18T12:00:00.000Z');
const MINUTE_MS = 60_000;

type Row = Record<string, unknown> & { id: string };
type Where = Record<string, unknown>;

function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([key, condition]) =>
    condition === null ? row[key] === null : row[key] === condition,
  );
}

function grant(id: string, overrides: Partial<Row> = {}): Row {
  return {
    id,
    userId: 'user-1',
    clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
    clientName: 'Claude',
    clientHost: 'claude.ai',
    scope: 'health:read',
    resource: 'https://mcp.systemvitals.link/mcp',
    createdAt: NOW,
    lastUsedAt: null,
    revokedAt: null,
    ...overrides,
  };
}

/** In-memory oAuthGrant table that interprets the service's queries. */
function setup(seed: Row[]) {
  const rows = new Map(seed.map((row) => [row.id, { ...row }]));
  const oAuthGrant = {
    findMany: jest.fn(
      ({
        where,
        orderBy,
        select,
      }: {
        where: Where;
        orderBy: Record<string, 'asc' | 'desc'>[];
        select: Record<string, true>;
      }) => {
        const sorted = [...rows.values()]
          .filter((row) => matches(row, where))
          .sort((a, b) => {
            for (const order of orderBy) {
              const [[key, direction]] = Object.entries(order);
              const left = a[key] as Date | string;
              const right = b[key] as Date | string;
              if (left < right) return direction === 'asc' ? -1 : 1;
              if (left > right) return direction === 'asc' ? 1 : -1;
            }
            return 0;
          });
        return Promise.resolve(
          sorted.map((row) =>
            Object.fromEntries(
              Object.keys(select).map((key) => [key, row[key]]),
            ),
          ),
        );
      },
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
  };
  const prisma = { oAuthGrant } as unknown as PrismaService;
  return { service: new ConnectedAppsService(prisma), rows };
}

describe('ConnectedAppsService', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  describe('list', () => {
    it("returns only the user's non-revoked grants, newest first", async () => {
      const lastUsedAt = new Date(NOW.getTime() - MINUTE_MS);
      const { service } = setup([
        grant('old', { createdAt: new Date(NOW.getTime() - 3 * MINUTE_MS) }),
        grant('new', {
          createdAt: new Date(NOW.getTime() - MINUTE_MS),
          clientName: 'ChatGPT',
          clientHost: 'chatgpt.com',
          lastUsedAt,
        }),
        grant('revoked', {
          createdAt: NOW,
          revokedAt: NOW,
        }),
        grant('other-user', { createdAt: NOW, userId: 'user-2' }),
      ]);

      await expect(service.list('user-1')).resolves.toEqual([
        {
          id: 'new',
          clientName: 'ChatGPT',
          clientHost: 'chatgpt.com',
          scope: 'health:read',
          createdAt: new Date(NOW.getTime() - MINUTE_MS),
          lastUsedAt,
        },
        {
          id: 'old',
          clientName: 'Claude',
          clientHost: 'claude.ai',
          scope: 'health:read',
          createdAt: new Date(NOW.getTime() - 3 * MINUTE_MS),
          lastUsedAt: null,
        },
      ]);
    });

    it('returns an empty list when the user has no connected apps', async () => {
      const { service } = setup([grant('other-user', { userId: 'user-2' })]);

      await expect(service.list('user-1')).resolves.toEqual([]);
    });
  });

  describe('revoke', () => {
    it("revokes the user's own grant", async () => {
      const { service, rows } = setup([grant('mine')]);

      await expect(service.revoke('user-1', 'mine')).resolves.toBe(true);

      expect(rows.get('mine')?.revokedAt).toEqual(NOW);
    });

    it("returns false for another user's grant and changes nothing", async () => {
      const { service, rows } = setup([grant('theirs', { userId: 'user-2' })]);

      await expect(service.revoke('user-1', 'theirs')).resolves.toBe(false);

      expect(rows.get('theirs')?.revokedAt).toBeNull();
    });

    it('returns false for an unknown or already revoked grant', async () => {
      const earlier = new Date(NOW.getTime() - MINUTE_MS);
      const { service, rows } = setup([
        grant('revoked', { revokedAt: earlier }),
      ]);

      await expect(service.revoke('user-1', 'missing')).resolves.toBe(false);
      await expect(service.revoke('user-1', 'revoked')).resolves.toBe(false);

      expect(rows.get('revoked')?.revokedAt).toEqual(earlier);
    });
  });
});
