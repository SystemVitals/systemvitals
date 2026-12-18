import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../prisma/prisma.service';
import { hashToken } from '../tokens/token.util';
import { OAuthAccessTokenService } from './oauth-access-token.service';

const NOW = new Date('2026-12-18T12:00:00.000Z');
const RESOURCE = 'https://mcp.example.com/mcp';
const TOKEN = 'svo_abc';

function record(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tok-1',
    kind: 'ACCESS',
    tokenHash: hashToken(TOKEN),
    expiresAt: new Date(NOW.getTime() + 60_000),
    grant: {
      id: 'grant-1',
      userId: 'user-1',
      resource: RESOURCE,
      revokedAt: null,
      lastUsedAt: null,
      user: { email: 'user@example.com', suspendedAt: null },
    },
    ...overrides,
  };
}

function setup(token: unknown) {
  const findUnique = jest.fn().mockResolvedValue(token);
  const update = jest.fn().mockResolvedValue({});
  const prisma = {
    oAuthToken: { findUnique },
    oAuthGrant: { update },
  } as unknown as PrismaService;
  const config = {
    get: (key: string) =>
      ({
        OAUTH_ISSUER: 'https://api.example.com',
        MCP_RESOURCE_URL: RESOURCE,
      })[key],
  } as unknown as ConfigService;
  return {
    service: new OAuthAccessTokenService(prisma, config),
    findUnique,
    update,
  };
}

describe('OAuthAccessTokenService.validate', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  it('returns an oauth principal for a valid token', async () => {
    const { service, findUnique } = setup(record());
    await expect(service.validate(TOKEN)).resolves.toEqual({
      userId: 'user-1',
      email: 'user@example.com',
      authKind: 'oauth',
      oauth: { grantId: 'grant-1', scopes: ['health:read'] },
    });
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tokenHash: hashToken(TOKEN) } }),
    );
  });

  it.each([
    ['unknown hash', null],
    ['refresh kind', record({ kind: 'REFRESH' })],
    ['expired', record({ expiresAt: new Date(NOW.getTime() - 1) })],
    [
      'revoked grant',
      record({
        grant: { ...record().grant, revokedAt: new Date(NOW.getTime() - 1) },
      }),
    ],
    [
      'suspended user',
      record({
        grant: {
          ...record().grant,
          user: { email: 'u@example.com', suspendedAt: NOW },
        },
      }),
    ],
    [
      'resource mismatch',
      record({ grant: { ...record().grant, resource: 'https://other/mcp' } }),
    ],
  ])('rejects %s', async (_name, token) => {
    const { service, update } = setup(token);
    await expect(service.validate(TOKEN)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects when OAuth is not configured', async () => {
    const { service } = setup(record());
    (service as unknown as { config: ConfigService }).config = {
      get: () => undefined,
    } as unknown as ConfigService;
    await expect(service.validate(TOKEN)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('touches lastUsedAt when null', async () => {
    const { service, update } = setup(record());
    await service.validate(TOKEN);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'grant-1' },
      data: { lastUsedAt: NOW },
    });
  });

  it('touches lastUsedAt when older than 5 minutes', async () => {
    const base = record();
    const { service, update } = setup(
      record({
        grant: {
          ...base.grant,
          lastUsedAt: new Date(NOW.getTime() - 5 * 60_000 - 1),
        },
      }),
    );
    await service.validate(TOKEN);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('does not touch lastUsedAt when recent', async () => {
    const base = record();
    const { service, update } = setup(
      record({
        grant: { ...base.grant, lastUsedAt: new Date(NOW.getTime() - 60_000) },
      }),
    );
    await service.validate(TOKEN);
    expect(update).not.toHaveBeenCalled();
  });
});
