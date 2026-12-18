import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { FastifyRequest } from 'fastify';
import { NonImpersonatedSessionGuard } from '../auth/account-session.guard';
import type { JwtUser } from '../auth/jwt.strategy';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { ConnectedAppsService } from './connected-apps.service';
import type { OAuthAuthorizationService } from './oauth-authorization.service';
import { OAuthResolver } from './oauth.resolver';

const USER: JwtUser = { userId: 'user-1', email: 'user@example.com' };

function request(cookies: Record<string, string>): FastifyRequest {
  return { cookies } as unknown as FastifyRequest;
}

describe('OAuthResolver', () => {
  const authorization = {
    describe: jest.fn(),
    approve: jest.fn(),
    deny: jest.fn(),
  };
  const connectedApps = { list: jest.fn(), revoke: jest.fn() };
  const resolver = new OAuthResolver(
    authorization as unknown as OAuthAuthorizationService,
    connectedApps as unknown as ConnectedAppsService,
  );
  const cookies = {
    sv_oauth_req1: 'secret-1',
    sv_oauth_req2: 'secret-2',
    other: 'x',
  };

  beforeEach(() => jest.resetAllMocks());

  it('describes the request with its own binding cookie', async () => {
    const model = {
      id: 'req2',
      clientName: 'Claude',
      clientHost: 'claude.ai',
      scope: 'health:read',
      expiresAt: new Date('2026-12-18T12:10:00.000Z'),
    };
    authorization.describe.mockResolvedValue(model);

    await expect(
      resolver.oauthAuthorizationRequest(USER, 'req2', request(cookies)),
    ).resolves.toBe(model);
    expect(authorization.describe).toHaveBeenCalledWith(
      'user-1',
      'req2',
      'secret-2',
    );
  });

  it('passes no binding secret when the cookie is missing', async () => {
    authorization.approve.mockResolvedValue('https://claude.ai/cb?code=svc_x');

    await resolver.approveOAuthAuthorization(USER, 'req3', request(cookies));

    expect(authorization.approve).toHaveBeenCalledWith(
      'user-1',
      'req3',
      undefined,
    );
  });

  it('wraps the approval redirect', async () => {
    authorization.approve.mockResolvedValue('https://claude.ai/cb?code=svc_x');

    await expect(
      resolver.approveOAuthAuthorization(USER, 'req1', request(cookies)),
    ).resolves.toEqual({ redirectUrl: 'https://claude.ai/cb?code=svc_x' });
    expect(authorization.approve).toHaveBeenCalledWith(
      'user-1',
      'req1',
      'secret-1',
    );
  });

  it('wraps the denial redirect', async () => {
    authorization.deny.mockResolvedValue(
      'https://claude.ai/cb?error=access_denied',
    );

    await expect(
      resolver.denyOAuthAuthorization(USER, 'req1', request(cookies)),
    ).resolves.toEqual({
      redirectUrl: 'https://claude.ai/cb?error=access_denied',
    });
    expect(authorization.deny).toHaveBeenCalledWith(
      'user-1',
      'req1',
      'secret-1',
    );
  });

  it("lists the signed-in user's connected apps", async () => {
    const apps = [
      {
        id: 'grant-1',
        clientName: 'Claude',
        clientHost: 'claude.ai',
        scope: 'health:read',
        createdAt: new Date('2026-12-18T12:00:00.000Z'),
        lastUsedAt: null,
      },
    ];
    connectedApps.list.mockResolvedValue(apps);

    await expect(resolver.connectedApps(USER)).resolves.toBe(apps);
    expect(connectedApps.list).toHaveBeenCalledWith('user-1');
  });

  it("revokes one of the signed-in user's connected apps", async () => {
    connectedApps.revoke.mockResolvedValue(true);

    await expect(resolver.revokeConnectedApp(USER, 'grant-1')).resolves.toBe(
      true,
    );
    expect(connectedApps.revoke).toHaveBeenCalledWith('user-1', 'grant-1');
  });

  it('requires a non-impersonated account session for every operation', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, OAuthResolver)).toEqual([
      JwtAuthGuard,
      NonImpersonatedSessionGuard,
    ]);
  });
});
