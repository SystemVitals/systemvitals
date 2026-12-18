import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiAuthGuard } from './api-auth.guard';
import type { ApiPrincipal } from './api-principal';

function httpContext(): ExecutionContext {
  return { getType: () => 'http' } as unknown as ExecutionContext;
}

describe('ApiAuthGuard outside GraphQL', () => {
  const guard = new ApiAuthGuard();
  const user = { userId: 'u1', email: 'agent@example.test' };
  const session = { ...user, authKind: 'session' } as ApiPrincipal;
  const apiToken = {
    ...user,
    authKind: 'api-token',
    apiToken: {
      id: 't1',
      projectId: null,
      capabilities: ['account:manage'],
      legacyScopes: [],
    },
  } as ApiPrincipal;
  const oauth = {
    ...user,
    authKind: 'oauth',
    oauth: { grantId: 'g1', scopes: ['health:read'] },
  } as ApiPrincipal;

  it.each([session, apiToken])('passes a %# principal through', (principal) => {
    expect(guard.handleRequest(null, principal, undefined, httpContext())).toBe(
      principal,
    );
  });

  it('refuses an OAuth principal, whose allowlist covers GraphQL only', () => {
    expect(() =>
      guard.handleRequest(null, oauth, undefined, httpContext()),
    ).toThrow(ForbiddenException);
  });

  it('rejects a missing principal', () => {
    expect(() =>
      guard.handleRequest(null, false, undefined, httpContext()),
    ).toThrow(UnauthorizedException);
  });
});
