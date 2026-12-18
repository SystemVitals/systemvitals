import { ForbiddenException } from '@nestjs/common';
import type {
  ApiPrincipal,
  ApiTokenMetadata,
  OAuthPrincipal,
} from './api-principal';
import { requireCheckAccess, requireOperationAccess } from './token-policy';

function sessionPrincipal(): ApiPrincipal {
  return {
    userId: 'user-1',
    email: 'user@example.com',
    authKind: 'session',
  };
}

function apiTokenPrincipal(
  overrides: Partial<ApiTokenMetadata> = {},
): ApiPrincipal {
  return {
    userId: 'user-1',
    email: 'user@example.com',
    authKind: 'api-token',
    apiToken: {
      id: 'token-1',
      projectId: 'project-1',
      capabilities: ['checks:read', 'checks:write'],
      legacyScopes: [],
      ...overrides,
    },
  };
}

describe('account personal access policy', () => {
  const account = () =>
    apiTokenPrincipal({
      projectId: null,
      capabilities: ['account:manage'],
      legacyScopes: [],
    });
  it.each([
    'me',
    'createOrganization',
    'deleteOrganization',
    'createChannel',
    'createStatusPage',
    'organizationMembers',
    'inviteMember',
    'acceptInvite',
    'moveCheck',
    'organizationCheckAllowance',
    'accountOverview',
    'accountDownChecks',
    'telegramConnectionPreview',
    'connectTelegramChannel',
    'createBillingCheckout',
    'createBillingPortal',
  ])('allows product account operation %s', (operation) => {
    expect(() => requireOperationAccess(account(), operation)).not.toThrow();
  });
  it.each([
    'setPassword',
    'apiTokens',
    'createApiToken',
    'createScopedApiToken',
    'createPersonalAccessToken',
    'revokeApiToken',
    'adminPing',
    'adminImpersonate',
    'unknownFutureOperation',
  ])('denies privileged operation %s', (operation) => {
    expect(() => requireOperationAccess(account(), operation)).toThrow(
      ForbiddenException,
    );
  });
  it('allows check reads and writes in different workspaces', () => {
    for (const project of ['project-1', 'project-2']) {
      expect(() =>
        requireCheckAccess(account(), 'checks:read', project),
      ).not.toThrow();
      expect(() =>
        requireCheckAccess(account(), 'checks:write', project),
      ).not.toThrow();
    }
  });
});

describe('requireCheckAccess', () => {
  it('allows session principals without scope or project checks', () => {
    expect(() =>
      requireCheckAccess(sessionPrincipal(), 'checks:write', 'project-2'),
    ).not.toThrow();
  });

  it('allows a scoped token with the capability for the requested project', () => {
    expect(() =>
      requireCheckAccess(
        apiTokenPrincipal({ capabilities: ['checks:read'] }),
        'checks:read',
        'project-1',
      ),
    ).not.toThrow();
  });

  it('rejects a scoped token used for a different project', () => {
    expect(() => {
      requireCheckAccess(
        apiTokenPrincipal({ capabilities: ['checks:read'] }),
        'checks:read',
        'project-2',
      );
    }).toThrow(
      new ForbiddenException('Credential is bound to a different project'),
    );
  });

  it('rejects a read-only token used for a check write', () => {
    expect(() => {
      requireCheckAccess(
        apiTokenPrincipal({ capabilities: ['checks:read'] }),
        'checks:write',
        'project-1',
      );
    }).toThrow(new ForbiddenException('Missing capability: checks:write'));
  });

  it('allows legacy read scope for check reads', () => {
    expect(() =>
      requireCheckAccess(
        apiTokenPrincipal({ capabilities: [], legacyScopes: ['read'] }),
        'checks:read',
        'project-1',
      ),
    ).not.toThrow();
  });

  it('allows legacy write scope for check reads and writes', () => {
    const principal = apiTokenPrincipal({
      capabilities: [],
      legacyScopes: ['write'],
    });

    expect(() =>
      requireCheckAccess(principal, 'checks:read', 'project-1'),
    ).not.toThrow();
    expect(() =>
      requireCheckAccess(principal, 'checks:write', 'project-1'),
    ).not.toThrow();
  });
});

describe('requireOperationAccess', () => {
  it.each([
    'apiCredential',
    'managedTelegramBot',
    'checks',
    'check',
    'checkBySlug',
    'checkByOrganizationSlug',
    'events',
    'nextExpectedAt',
    'notificationChannelIds',
    'createCheck',
    'createActiveCheck',
    'updateCheck',
    'setCheckChannelEnabled',
    'pauseCheck',
    'resumeCheck',
    'deleteCheck',
  ])('allows scoped tokens to resolve %s', (operationName) => {
    expect(() =>
      requireOperationAccess(apiTokenPrincipal(), operationName),
    ).not.toThrow();
  });

  it.each([
    'telegramConnectionPreview',
    'connectTelegramChannel',
    'moveCheck',
    'organizationCheckAllowance',
    'accountOverview',
    'accountDownChecks',
  ])(
    'allows sessions to resolve the session-only operation %s',
    (operationName) => {
      expect(() =>
        requireOperationAccess(sessionPrincipal(), operationName),
      ).not.toThrow();
    },
  );

  it.each([
    'telegramConnectionPreview',
    'connectTelegramChannel',
    'moveCheck',
    'organizationCheckAllowance',
    'accountOverview',
    'accountDownChecks',
  ])(
    'denies scoped API tokens from the session-only operation %s',
    (operationName) => {
      expect(() => {
        requireOperationAccess(apiTokenPrincipal(), operationName);
      }).toThrow(new ForbiddenException('Account session required'));
    },
  );

  it.each([
    'telegramConnectionPreview',
    'connectTelegramChannel',
    'moveCheck',
    'organizationCheckAllowance',
    'accountOverview',
    'accountDownChecks',
  ])(
    'denies legacy-broad API tokens from the session-only operation %s',
    (operationName) => {
      expect(() => {
        requireOperationAccess(
          apiTokenPrincipal({
            projectId: null,
            capabilities: [],
            legacyScopes: ['write'],
          }),
          operationName,
        );
      }).toThrow(new ForbiddenException('Account session required'));
    },
  );

  it.each([
    'me',
    'projects',
    'channels',
    'organizationMembers',
    'statusPages',
    'mySubscription',
    'apiTokens',
    'adminPing',
    'adminImpersonate',
  ])(
    'denies scoped tokens from the non-check operation %s',
    (operationName) => {
      expect(() => {
        requireOperationAccess(apiTokenPrincipal(), operationName);
      }).toThrow(
        new ForbiddenException(
          'Scoped credential cannot access this operation',
        ),
      );
    },
  );

  it.each([
    sessionPrincipal(),
    apiTokenPrincipal({
      projectId: null,
      capabilities: [],
      legacyScopes: ['write'],
    }),
  ])('preserves broad operation access for %#', (principal) => {
    expect(() => requireOperationAccess(principal, 'adminPing')).not.toThrow();
  });

  it('denies an API token that is neither scoped nor truly legacy broad', () => {
    expect(() => {
      requireOperationAccess(
        apiTokenPrincipal({
          projectId: null,
          capabilities: [],
          legacyScopes: [],
        }),
        'me',
      );
    }).toThrow(
      new ForbiddenException('Scoped credential cannot access this operation'),
    );
  });
});

describe('oauth health:read policy', () => {
  const oauth = (): OAuthPrincipal => ({
    userId: 'user-1',
    email: 'user@example.com',
    authKind: 'oauth',
    oauth: { grantId: 'grant-1', scopes: ['health:read'] },
  });
  it.each([
    'apiCredential',
    'accountDownChecks',
    'healthOverview',
    'checkEvidence',
  ])('oauth may call %s', (operation) => {
    expect(() => requireOperationAccess(oauth(), operation)).not.toThrow();
  });
  it.each([
    'check',
    'checks',
    'events',
    'me',
    'accountOverview',
    'createCheck',
    'createBillingCheckout',
    'apiTokens',
  ])('oauth is forbidden from %s', (operation) => {
    expect(() => requireOperationAccess(oauth(), operation)).toThrow(
      new ForbiddenException('OAuth credential cannot access this operation'),
    );
  });
  it('oauth cannot write checks', () => {
    expect(() => requireCheckAccess(oauth(), 'checks:write', 'p')).toThrow(
      ForbiddenException,
    );
  });
  it('oauth can read checks', () => {
    expect(() => requireCheckAccess(oauth(), 'checks:read', 'p')).not.toThrow();
  });
  it.each(['healthOverview', 'checkEvidence'])(
    'account PAT may call %s',
    (operation) => {
      const account = apiTokenPrincipal({
        projectId: null,
        capabilities: ['account:manage'],
        legacyScopes: [],
      });
      expect(() => requireOperationAccess(account, operation)).not.toThrow();
    },
  );
  it('scoped token cannot call healthOverview', () => {
    expect(() =>
      requireOperationAccess(apiTokenPrincipal(), 'healthOverview'),
    ).toThrow(new ForbiddenException('Account session required'));
  });
});
