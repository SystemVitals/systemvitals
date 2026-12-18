import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@systemvitals/database';
import {
  AccountEntitlementsService,
  type AccountEntitlements,
} from '../billing/account-entitlements.service';
import type { PrismaService } from '../prisma/prisma.service';
import { ChecksService } from './checks.service';

const account: AccountEntitlements = {
  plan: 'SOLO',
  limits: { maxChecks: 2, minIntervalSeconds: 60 },
  checkCount: 1,
  organizationCount: 2,
};

const destinationAccount: AccountEntitlements = {
  plan: 'FLEET',
  limits: { maxChecks: 100, minIntervalSeconds: 60 },
  checkCount: 5,
  organizationCount: 3,
};

const sourceProject = {
  id: 'project-source',
  organizationId: 'org-source',
  organization: { creatorUserId: 'creator-source' },
};

const destinationProject = {
  id: 'project-destination',
  organizationId: 'org-destination',
  organization: { creatorUserId: 'creator-destination' },
};

const movingCheck = {
  id: 'check-1',
  name: 'Nightly backup',
  slug: 'nightly-backup',
  type: 'HEARTBEAT',
  status: 'PAUSED',
  projectId: sourceProject.id,
  pingSlug: 'stable-ping',
  periodSeconds: 30,
  graceSeconds: 10,
  schedule: null,
  tz: null,
  target: null,
  method: null,
  expectedStatus: null,
  intervalSeconds: null,
  timeoutMs: null,
  lastEventAt: null,
  project: sourceProject,
};

function harness(member = true) {
  const order: string[] = [];
  const tx = {
    project: {
      findUnique: jest.fn().mockImplementation(() => {
        order.push('project');
        return {
          id: 'project-a',
          organizationId: 'org-a',
          organization: { creatorUserId: 'creator' },
        };
      }),
    },
    membership: {
      findUnique: jest.fn().mockImplementation(() => {
        order.push('member');
        return member ? { id: 'membership' } : null;
      }),
    },
    $queryRaw: jest.fn().mockImplementation(() => {
      order.push('rowLock');
      return [];
    }),
    check: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }: { data: object }) => {
        order.push('create');
        return { id: 'check', ...data };
      }),
      update: jest.fn(),
    },
  };
  const prisma = {
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const entitlements = {
    lockUsers: jest.fn().mockImplementation(() => order.push('lock')),
    forUser: jest.fn().mockImplementation(() => {
      order.push('count');
      return account;
    }),
    assertInterval: jest.fn(),
    assertCanAddCheck: jest.fn(),
  };
  return {
    order,
    tx,
    prisma,
    entitlements,
    service: new ChecksService(
      prisma as unknown as PrismaService,
      entitlements as unknown as AccountEntitlementsService,
    ),
  };
}

type ProjectBoundUpdate = (
  userId: string,
  checkId: string,
  expectedProjectId: string,
  input: { intervalSeconds?: number; name?: string },
) => Promise<unknown>;

type ProjectBoundMutation = (
  userId: string,
  checkId: string,
  expectedProjectId: string,
) => Promise<unknown>;

type SetCheckChannelEnabled = (
  userId: string,
  checkId: string,
  expectedProjectId: string,
  channelId: string,
  enabled: boolean,
) => Promise<unknown>;

function updateWithProjectBinding(
  service: ChecksService,
  userId: string,
  checkId: string,
  expectedProjectId: string,
  input: { intervalSeconds?: number; name?: string },
) {
  return (service.update as unknown as ProjectBoundUpdate).call(
    service,
    userId,
    checkId,
    expectedProjectId,
    input,
  );
}

function mutationWithProjectBinding(
  service: ChecksService,
  mutation: 'pause' | 'resume' | 'delete',
  userId: string,
  checkId: string,
  expectedProjectId: string,
) {
  return (service[mutation] as unknown as ProjectBoundMutation).call(
    service,
    userId,
    checkId,
    expectedProjectId,
  );
}

function setCheckChannelEnabled(
  service: ChecksService,
  userId: string,
  checkId: string,
  expectedProjectId: string,
  channelId: string,
  enabled: boolean,
) {
  return (
    service as unknown as {
      setCheckChannelEnabled: SetCheckChannelEnabled;
    }
  ).setCheckChannelEnabled(
    userId,
    checkId,
    expectedProjectId,
    channelId,
    enabled,
  );
}

function staleMutationHarness() {
  const movedCheck = {
    ...movingCheck,
    projectId: destinationProject.id,
    project: destinationProject,
  };
  const check = {
    findUnique: jest
      .fn()
      .mockResolvedValueOnce(movingCheck)
      .mockResolvedValue(movedCheck),
    update: jest.fn().mockResolvedValue(movedCheck),
    delete: jest.fn().mockResolvedValue(movedCheck),
  };
  const membership = {
    findUnique: jest.fn().mockResolvedValue({ id: 'destination-membership' }),
  };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    check,
    membership,
    project: {
      findUnique: jest.fn().mockResolvedValue(sourceProject),
    },
  };
  const prisma = {
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
    check,
    membership,
  };
  const entitlements = {
    lockUsers: jest.fn(),
    forUser: jest.fn(),
    assertInterval: jest.fn(),
    assertCanAddCheck: jest.fn(),
  };
  return {
    tx,
    prisma,
    service: new ChecksService(
      prisma as unknown as PrismaService,
      entitlements as unknown as AccountEntitlementsService,
    ),
  };
}

function creatorStableMutationHarness() {
  const order: string[] = [];
  const check = {
    findUnique: jest.fn().mockImplementation(() => {
      order.push(
        check.findUnique.mock.calls.length === 1
          ? 'check:initial'
          : 'check:fresh',
      );
      return movingCheck;
    }),
    update: jest.fn().mockImplementation(() => {
      order.push('mutation');
      return movingCheck;
    }),
    delete: jest.fn().mockImplementation(() => {
      order.push('mutation');
      return movingCheck;
    }),
  };
  const tx = {
    check,
    project: {
      findUnique: jest.fn().mockImplementation(() => {
        order.push('project:stable');
        return sourceProject;
      }),
    },
    membership: {
      findUnique: jest.fn().mockImplementation(() => {
        order.push('membership');
        return { id: 'source-membership' };
      }),
    },
    $queryRaw: jest.fn().mockImplementation((strings: TemplateStringsArray) => {
      const query = strings.join(' ');
      order.push(
        query.includes('FROM checks') ? 'lock:check' : 'lock:membership',
      );
      return [];
    }),
  };
  const prisma = {
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const entitlements = {
    lockUsers: jest.fn().mockImplementation(() => {
      order.push('lock:creator');
    }),
    forUser: jest.fn(),
    assertInterval: jest.fn(),
    assertCanAddCheck: jest.fn(),
  };
  return {
    order,
    tx,
    prisma,
    entitlements,
    service: new ChecksService(
      prisma as unknown as PrismaService,
      entitlements as unknown as AccountEntitlementsService,
    ),
  };
}

function moveHarness() {
  const order: string[] = [];
  const roles: Record<string, string | null> = {
    [sourceProject.organizationId]: 'OWNER',
    [destinationProject.organizationId]: 'OWNER',
  };
  const projects: Record<
    string,
    {
      id: string;
      organizationId: string;
      organization: { creatorUserId: string };
    }
  > = {
    [sourceProject.id]: sourceProject,
    [destinationProject.id]: destinationProject,
    'project-same-org': {
      id: 'project-same-org',
      organizationId: sourceProject.organizationId,
      organization: { creatorUserId: 'creator-source' },
    },
  };
  let currentCheck = { ...movingCheck };

  const tx = {
    project: {
      findUnique: jest
        .fn()
        .mockImplementation(({ where }: { where: { id: string } }) => {
          order.push(`project:${where.id}`);
          return projects[where.id] ?? null;
        }),
    },
    membership: {
      findUnique: jest.fn().mockImplementation(
        ({
          where,
        }: {
          where: {
            userId_organizationId: {
              userId: string;
              organizationId: string;
            };
          };
        }) => {
          const organizationId = where.userId_organizationId.organizationId;
          order.push(`membership:${organizationId}`);
          const role = roles[organizationId];
          return role === null || role === undefined ? null : { role };
        },
      ),
    },
    $queryRaw: jest
      .fn()
      .mockImplementation(
        (strings: TemplateStringsArray, ...values: string[]) => {
          const query = strings.join(' ');
          if (query.includes('FROM checks')) {
            order.push('lock:check');
          } else if (query.includes('FROM memberships')) {
            order.push(`lock:membership:${values[1]}`);
          } else if (query.includes('pg_advisory_xact_lock')) {
            order.push('lock:project-coordination');
          } else if (query.includes('FROM status_pages')) {
            order.push('lock:status-pages');
          }
          return [];
        },
      ),
    check: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockImplementation(() => {
        order.push('check:findUnique');
        return currentCheck;
      }),
      findFirst: jest.fn().mockImplementation(() => {
        order.push('check:collision');
        return null;
      }),
      update: jest
        .fn()
        .mockImplementation(
          ({
            data,
          }: {
            where: { id: string };
            data: { projectId: string };
          }) => {
            order.push('check:update');
            currentCheck = {
              ...currentCheck,
              ...data,
              project: projects[data.projectId],
            };
            return currentCheck;
          },
        ),
    },
    statusPage: {
      findMany: jest.fn().mockImplementation(() => {
        order.push('statusPage:findMany');
        return [
          { id: 'page-1', checkIds: ['check-1', 'check-2'] },
          { id: 'page-2', checkIds: ['check-1'] },
        ];
      }),
      update: jest
        .fn()
        .mockImplementation(
          ({ where, data }: { where: { id: string }; data: object }) => {
            order.push(`statusPage:update:${where.id}`);
            return { id: where.id, ...data };
          },
        ),
    },
    checkChannelExclusion: {
      deleteMany: jest.fn().mockImplementation(() => {
        order.push('checkChannelExclusion:deleteMany');
        return { count: 1 };
      }),
    },
  };
  const prisma = {
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const entitlements = {
    lockUsers: jest.fn().mockImplementation(() => {
      order.push('lock:creators');
    }),
    forUser: jest.fn().mockImplementation(() => {
      order.push('entitlements:destination');
      return destinationAccount;
    }),
    assertInterval: jest.fn(),
    assertCanAddCheck: jest.fn().mockImplementation(() => {
      order.push('entitlements:assertCanAddCheck');
    }),
  };

  return {
    order,
    roles,
    projects,
    tx,
    prisma,
    entitlements,
    service: new ChecksService(
      prisma as unknown as PrismaService,
      entitlements as unknown as AccountEntitlementsService,
    ),
  };
}

function channelToggleHarness() {
  const order: string[] = [];
  let excluded = false;
  const enabledChannels = [
    { id: 'channel-later' },
    { id: 'channel-earlier-b' },
    { id: 'channel-earlier-a' },
  ];
  const channel = {
    id: 'channel-earlier-b',
    enabled: true,
  };
  const check = {
    ...movingCheck,
    projectId: sourceProject.id,
    project: sourceProject,
  };
  const tx = {
    $queryRaw: jest.fn().mockImplementation((strings: TemplateStringsArray) => {
      const query = strings.join(' ');
      if (query.includes('FROM notification_channels')) {
        order.push('lock:channel');
      }
      return [];
    }),
    check: {
      findUnique: jest.fn().mockResolvedValue(check),
    },
    project: {
      findUnique: jest.fn().mockResolvedValue(sourceProject),
    },
    membership: {
      findUnique: jest.fn().mockResolvedValue({ id: 'membership' }),
    },
    notificationChannel: {
      findFirst: jest.fn().mockImplementation(() => {
        order.push('validate:channel');
        return channel;
      }),
      findMany: jest
        .fn()
        .mockImplementation(() =>
          enabledChannels.filter(({ id }) => !(excluded && id === channel.id)),
        ),
    },
    checkChannelExclusion: {
      upsert: jest.fn().mockImplementation(() => {
        order.push('exclusion:upsert');
        excluded = true;
        return {
          checkId: check.id,
          channelId: channel.id,
        };
      }),
      deleteMany: jest.fn().mockImplementation(() => {
        order.push('exclusion:deleteMany');
        const count = excluded ? 1 : 0;
        excluded = false;
        return { count };
      }),
    },
  };
  const prisma = {
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
    notificationChannel: {
      findMany: jest.fn(),
    },
  };
  const entitlements = {
    lockUsers: jest.fn(),
    forUser: jest.fn(),
    assertInterval: jest.fn(),
    assertCanAddCheck: jest.fn(),
  };

  return {
    order,
    channel,
    check,
    tx,
    prisma,
    entitlements,
    service: new ChecksService(
      prisma as unknown as PrismaService,
      entitlements as unknown as AccountEntitlementsService,
    ),
  };
}

function readHarness() {
  const checks = [
    {
      id: 'check-1',
      name: 'API',
      slug: 'api',
      projectId: 'project-a',
    },
    {
      id: 'check-2',
      name: 'Worker',
      slug: 'worker',
      projectId: 'project-a',
    },
  ];
  const project = { id: 'project-a', organizationId: 'org-a' };
  const activeChannels = [
    { id: 'channel-1' },
    { id: 'channel-2' },
    { id: 'channel-3' },
  ];
  const exclusions = [
    { checkId: 'check-1', channelId: 'channel-2' },
    { checkId: 'check-2', channelId: 'channel-1' },
    { checkId: 'check-2', channelId: 'channel-3' },
  ];
  const prisma = {
    project: {
      findUnique: jest.fn().mockResolvedValue(project),
    },
    membership: {
      findUnique: jest.fn().mockResolvedValue({ id: 'membership-1' }),
    },
    check: {
      findMany: jest.fn().mockResolvedValue(checks),
      findUnique: jest.fn().mockResolvedValue({ ...checks[0], project }),
      findFirst: jest.fn().mockResolvedValue(checks[0]),
    },
    notificationChannel: {
      findMany: jest.fn().mockResolvedValue(activeChannels),
    },
    checkChannelExclusion: {
      findMany: jest.fn().mockResolvedValue(exclusions),
    },
  };
  const entitlements = {
    lockUsers: jest.fn(),
    forUser: jest.fn(),
    assertInterval: jest.fn(),
    assertCanAddCheck: jest.fn(),
  };

  return {
    checks,
    project,
    activeChannels,
    exclusions,
    prisma,
    service: new ChecksService(
      prisma as unknown as PrismaService,
      entitlements as unknown as AccountEntitlementsService,
    ),
  };
}

describe('ChecksService effective notification channels', () => {
  it('returns only enabled same-project channels without matching exclusions', async () => {
    const h = readHarness();
    h.prisma.notificationChannel.findMany.mockResolvedValue([
      { id: 'channel-1' },
      { id: 'channel-3' },
    ]);

    await expect(
      h.service.effectiveNotificationChannelIds('check-1', h.project.id),
    ).resolves.toEqual(['channel-1', 'channel-3']);

    expect(h.prisma.notificationChannel.findMany).toHaveBeenCalledWith({
      where: {
        projectId: h.project.id,
        enabled: true,
        checkExclusions: { none: { checkId: 'check-1' } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
  });

  it('returns an empty list when every enabled channel is excluded', async () => {
    const h = readHarness();
    h.prisma.notificationChannel.findMany.mockResolvedValue([]);

    await expect(
      h.service.effectiveNotificationChannelIds('check-1', h.project.id),
    ).resolves.toEqual([]);
  });

  it('ignores disabled and pending-verification channels', async () => {
    const h = readHarness();
    h.prisma.notificationChannel.findMany.mockResolvedValue([
      { id: 'verified-enabled' },
    ]);

    await expect(
      h.service.effectiveNotificationChannelIds('check-1', h.project.id),
    ).resolves.toEqual(['verified-enabled']);

    expect(h.prisma.notificationChannel.findMany).toHaveBeenCalledWith({
      where: {
        projectId: h.project.id,
        enabled: true,
        checkExclusions: { none: { checkId: 'check-1' } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
  });

  it('uses the provided transaction client', async () => {
    const h = readHarness();
    const tx = {
      notificationChannel: {
        findMany: jest.fn().mockResolvedValue([{ id: 'transaction-channel' }]),
      },
    };

    await expect(
      h.service.effectiveNotificationChannelIds(
        'check-1',
        h.project.id,
        tx as unknown as Prisma.TransactionClient,
      ),
    ).resolves.toEqual(['transaction-channel']);

    expect(tx.notificationChannel.findMany).toHaveBeenCalledTimes(1);
    expect(h.prisma.notificationChannel.findMany).not.toHaveBeenCalled();
  });

  it('loads active project channels and exclusions once for the entire list', async () => {
    const h = readHarness();

    await expect(h.service.list('member', h.project.id)).resolves.toEqual([
      {
        ...h.checks[0],
        notificationChannelIds: ['channel-1', 'channel-3'],
      },
      {
        ...h.checks[1],
        notificationChannelIds: ['channel-2'],
      },
    ]);

    expect(h.prisma.notificationChannel.findMany).toHaveBeenCalledTimes(1);
    expect(h.prisma.notificationChannel.findMany).toHaveBeenCalledWith({
      where: { projectId: h.project.id, enabled: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    expect(h.prisma.checkChannelExclusion.findMany).toHaveBeenCalledTimes(1);
    expect(h.prisma.checkChannelExclusion.findMany).toHaveBeenCalledWith({
      where: { checkId: { in: ['check-1', 'check-2'] } },
      select: { checkId: true, channelId: true },
    });
  });

  it('attaches effective channel IDs to single-check reads', async () => {
    const h = readHarness();
    h.prisma.notificationChannel.findMany.mockResolvedValue([
      { id: 'channel-1' },
      { id: 'channel-3' },
    ]);

    await expect(h.service.findOne('member', 'check-1')).resolves.toEqual({
      ...h.checks[0],
      project: h.project,
      organizationId: h.project.organizationId,
      notificationChannelIds: ['channel-1', 'channel-3'],
    });
    await expect(
      h.service.findBySlug('member', 'org', 'project', 'api'),
    ).resolves.toEqual({
      ...h.checks[0],
      notificationChannelIds: ['channel-1', 'channel-3'],
    });
  });
});

describe('ChecksService organization slug lookup', () => {
  it('folds organization membership into one check query', async () => {
    const h = readHarness();
    h.prisma.check.findFirst.mockResolvedValue({
      ...h.checks[0],
      project: { organizationId: h.project.organizationId },
    });

    await expect(
      h.service.findByOrganizationSlug('member', 'acme', 'api', 'project-a'),
    ).resolves.toEqual({
      ...h.checks[0],
      project: { organizationId: h.project.organizationId },
      organizationId: h.project.organizationId,
      notificationChannelIds: ['channel-1', 'channel-2', 'channel-3'],
    });

    expect(h.prisma.check.findFirst).toHaveBeenCalledWith({
      where: {
        slug: 'api',
        project: {
          id: 'project-a',
          organization: {
            slug: 'acme',
            memberships: { some: { userId: 'member' } },
          },
        },
      },
      include: {
        project: { select: { organizationId: true } },
      },
    });
  });

  it('does not add a project constraint for an account session', async () => {
    const h = readHarness();
    h.prisma.check.findFirst.mockResolvedValue({
      ...h.checks[0],
      project: { organizationId: h.project.organizationId },
    });

    await h.service.findByOrganizationSlug('member', 'acme', 'api');

    expect(h.prisma.check.findFirst).toHaveBeenCalledWith({
      where: {
        slug: 'api',
        project: {
          organization: {
            slug: 'acme',
            memberships: { some: { userId: 'member' } },
          },
        },
      },
      include: {
        project: { select: { organizationId: true } },
      },
    });
  });

  it.each(['inaccessible', 'missing'])(
    'returns the same not-found result for an %s organization check',
    async () => {
      const h = readHarness();
      h.prisma.check.findFirst.mockResolvedValue(null);

      await expect(
        h.service.findByOrganizationSlug(
          'member',
          'private',
          'hidden',
          'project-a',
        ),
      ).rejects.toEqual(new NotFoundException('Check not found'));

      expect(h.prisma.check.findFirst).toHaveBeenCalledTimes(1);
      expect(h.prisma.membership.findUnique).not.toHaveBeenCalled();
      expect(h.prisma.notificationChannel.findMany).not.toHaveBeenCalled();
    },
  );
});

describe('ChecksService legacy slug lookup', () => {
  it('folds a token project binding into the membership-aware check query', async () => {
    const h = readHarness();

    await h.service.findBySlug('member', 'acme', 'default', 'api', 'project-a');

    expect(h.prisma.check.findFirst).toHaveBeenCalledWith({
      where: {
        slug: 'api',
        project: {
          id: 'project-a',
          slug: 'default',
          organization: {
            slug: 'acme',
            memberships: { some: { userId: 'member' } },
          },
        },
      },
    });
  });

  it('does not add a project constraint for an account session', async () => {
    const h = readHarness();

    await h.service.findBySlug('member', 'acme', 'default', 'api');

    expect(h.prisma.check.findFirst).toHaveBeenCalledWith({
      where: {
        slug: 'api',
        project: {
          slug: 'default',
          organization: {
            slug: 'acme',
            memberships: { some: { userId: 'member' } },
          },
        },
      },
    });
  });

  it.each(['out-of-scope', 'missing'])(
    'returns the same one-query not-found result for an %s triple',
    async () => {
      const h = readHarness();
      h.prisma.check.findFirst.mockResolvedValue(null);

      await expect(
        h.service.findBySlug(
          'member',
          'private',
          'default',
          'hidden',
          'project-a',
        ),
      ).rejects.toEqual(new NotFoundException('Check not found'));

      expect(h.prisma.check.findFirst).toHaveBeenCalledTimes(1);
      expect(h.prisma.membership.findUnique).not.toHaveBeenCalled();
      expect(h.prisma.notificationChannel.findMany).not.toHaveBeenCalled();
    },
  );
});

describe('ChecksService setCheckChannelEnabled', () => {
  it.each([
    [false, 'exclusion:upsert'],
    [true, 'exclusion:deleteMany'],
  ] as const)(
    'locks the same-project channel before validation and the %s write',
    async (enabled, writeStep) => {
      const h = channelToggleHarness();

      await setCheckChannelEnabled(
        h.service,
        'owner',
        h.check.id,
        sourceProject.id,
        h.channel.id,
        enabled,
      );

      expect(h.tx.$queryRaw).toHaveBeenCalledTimes(3);
      const [query, channelId, projectId] = h.tx.$queryRaw.mock
        .calls[2] as unknown as [TemplateStringsArray, string, string];
      expect(query.join(' ')).toContain('SELECT id FROM notification_channels');
      expect(query.join(' ')).toContain('FOR UPDATE');
      expect([channelId, projectId]).toEqual([h.channel.id, sourceProject.id]);
      expect(h.order).toEqual(['lock:channel', 'validate:channel', writeStep]);
    },
  );

  it('upserts one exclusion and repeated disable remains idempotent', async () => {
    const h = channelToggleHarness();

    await expect(
      setCheckChannelEnabled(
        h.service,
        'owner',
        h.check.id,
        sourceProject.id,
        h.channel.id,
        false,
      ),
    ).resolves.toEqual(
      expect.objectContaining({
        id: h.check.id,
        notificationChannelIds: ['channel-later', 'channel-earlier-a'],
      }),
    );
    await expect(
      setCheckChannelEnabled(
        h.service,
        'owner',
        h.check.id,
        sourceProject.id,
        h.channel.id,
        false,
      ),
    ).resolves.toEqual(
      expect.objectContaining({
        notificationChannelIds: ['channel-later', 'channel-earlier-a'],
      }),
    );

    expect(h.tx.checkChannelExclusion.upsert).toHaveBeenCalledTimes(2);
    expect(h.tx.checkChannelExclusion.upsert).toHaveBeenLastCalledWith({
      where: {
        checkId_channelId: {
          checkId: h.check.id,
          channelId: h.channel.id,
        },
      },
      create: { checkId: h.check.id, channelId: h.channel.id },
      update: {},
    });
    expect(h.tx.checkChannelExclusion.deleteMany).not.toHaveBeenCalled();
  });

  it('deletes any exclusion and repeated enable remains idempotent', async () => {
    const h = channelToggleHarness();
    await setCheckChannelEnabled(
      h.service,
      'owner',
      h.check.id,
      sourceProject.id,
      h.channel.id,
      false,
    );

    await expect(
      setCheckChannelEnabled(
        h.service,
        'owner',
        h.check.id,
        sourceProject.id,
        h.channel.id,
        true,
      ),
    ).resolves.toEqual(
      expect.objectContaining({
        notificationChannelIds: [
          'channel-later',
          'channel-earlier-b',
          'channel-earlier-a',
        ],
      }),
    );
    await setCheckChannelEnabled(
      h.service,
      'owner',
      h.check.id,
      sourceProject.id,
      h.channel.id,
      true,
    );

    expect(h.tx.checkChannelExclusion.deleteMany).toHaveBeenCalledTimes(2);
    expect(h.tx.checkChannelExclusion.deleteMany).toHaveBeenLastCalledWith({
      where: { checkId: h.check.id, channelId: h.channel.id },
    });
  });

  it('does not disclose an unknown or cross-project channel', async () => {
    const h = channelToggleHarness();
    h.tx.notificationChannel.findFirst.mockResolvedValue(null);

    await expect(
      setCheckChannelEnabled(
        h.service,
        'owner',
        h.check.id,
        sourceProject.id,
        'other-project-channel',
        false,
      ),
    ).rejects.toEqual(new NotFoundException('Notification channel not found'));

    expect(h.tx.notificationChannel.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'other-project-channel',
        projectId: sourceProject.id,
      },
      select: { id: true, enabled: true },
    });
    expect(h.tx.checkChannelExclusion.upsert).not.toHaveBeenCalled();
    expect(h.tx.checkChannelExclusion.deleteMany).not.toHaveBeenCalled();
  });

  it.each(['disabled', 'pending-verification'])(
    'rejects a %s channel',
    async () => {
      const h = channelToggleHarness();
      h.tx.notificationChannel.findFirst.mockResolvedValue({
        id: h.channel.id,
        enabled: false,
      });

      await expect(
        setCheckChannelEnabled(
          h.service,
          'owner',
          h.check.id,
          sourceProject.id,
          h.channel.id,
          false,
        ),
      ).rejects.toEqual(
        new BadRequestException('Notification channel is not enabled'),
      );

      expect(h.tx.checkChannelExclusion.upsert).not.toHaveBeenCalled();
      expect(h.tx.checkChannelExclusion.deleteMany).not.toHaveBeenCalled();
    },
  );

  it('rejects a stale expected project before reading the channel', async () => {
    const h = channelToggleHarness();

    await expect(
      setCheckChannelEnabled(
        h.service,
        'owner',
        h.check.id,
        destinationProject.id,
        h.channel.id,
        false,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(h.entitlements.lockUsers).not.toHaveBeenCalled();
    expect(h.tx.notificationChannel.findFirst).not.toHaveBeenCalled();
  });

  it('rejects when the locked check moved after project authorization', async () => {
    const h = channelToggleHarness();
    h.tx.check.findUnique.mockResolvedValueOnce(h.check).mockResolvedValueOnce({
      ...h.check,
      projectId: destinationProject.id,
      project: destinationProject,
    });

    await expect(
      setCheckChannelEnabled(
        h.service,
        'owner',
        h.check.id,
        sourceProject.id,
        h.channel.id,
        false,
      ),
    ).rejects.toThrow('Check no longer belongs to the authorized project');

    expect(h.tx.notificationChannel.findFirst).not.toHaveBeenCalled();
    expect(h.tx.checkChannelExclusion.upsert).not.toHaveBeenCalled();
  });

  it('returns deterministically ordered committed IDs read in the write transaction', async () => {
    const h = channelToggleHarness();

    await expect(
      setCheckChannelEnabled(
        h.service,
        'owner',
        h.check.id,
        sourceProject.id,
        h.channel.id,
        false,
      ),
    ).resolves.toEqual({
      ...h.check,
      organizationId: sourceProject.organizationId,
      notificationChannelIds: ['channel-later', 'channel-earlier-a'],
    });

    expect(h.tx.notificationChannel.findMany).toHaveBeenCalledWith({
      where: {
        projectId: sourceProject.id,
        enabled: true,
        checkExclusions: { none: { checkId: h.check.id } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    expect(h.prisma.notificationChannel.findMany).not.toHaveBeenCalled();
  });
});

describe('ChecksService shared account quota', () => {
  it.each([
    [
      'heartbeat',
      60,
      (service: ChecksService) =>
        service.create('member', 'project-a', 'Heartbeat', 10, 60),
    ],
    [
      'cron',
      300,
      (service: ChecksService) =>
        service.create(
          'member',
          'project-a',
          'Cron',
          10,
          undefined,
          '*/5 * * * *',
          'UTC',
        ),
    ],
    [
      'HTTP',
      60,
      (service: ChecksService) =>
        service.createActiveCheck(
          'member',
          'project-a',
          'HTTP',
          'HTTP',
          'https://example.com',
          60,
          5000,
        ),
    ],
    [
      'TCP',
      60,
      (service: ChecksService) =>
        service.createActiveCheck(
          'member',
          'project-a',
          'TCP',
          'TCP',
          'example.com:443',
          60,
          5000,
        ),
    ],
  ])(
    'routes %s creation through the same transaction boundary',
    async (_, requestedInterval, run) => {
      const h = harness();

      await run(h.service);

      expect(h.prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(h.entitlements.lockUsers).toHaveBeenCalledWith(h.tx, ['creator']);
      expect(h.entitlements.forUser).toHaveBeenCalledWith(h.tx, 'creator');
      expect(h.entitlements.assertInterval).toHaveBeenCalledWith(
        account,
        requestedInterval,
      );
      expect(h.entitlements.assertCanAddCheck).toHaveBeenCalledWith(account);
      expect(h.tx.check.create).toHaveBeenCalledTimes(1);
      expect(h.order).toEqual([
        'project',
        'lock',
        'project',
        'rowLock',
        'member',
        'count',
        'create',
      ]);
    },
  );

  it('locks and authorizes membership after stabilizing the creator', async () => {
    const h = harness(false);

    await expect(
      h.service.create('outsider', 'project-a', 'Heartbeat', 10, 60),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(h.entitlements.lockUsers).toHaveBeenCalledWith(h.tx, ['creator']);
    expect(h.tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(h.tx.check.create).not.toHaveBeenCalled();
  });

  it('retries the whole creation transaction when creatorship changes', async () => {
    const h = harness();
    h.tx.project.findUnique
      .mockResolvedValueOnce({
        id: 'project-a',
        organizationId: 'org-a',
        organization: { creatorUserId: 'old-creator' },
      })
      .mockResolvedValueOnce({
        id: 'project-a',
        organizationId: 'org-a',
        organization: { creatorUserId: 'new-creator' },
      })
      .mockResolvedValue({
        id: 'project-a',
        organizationId: 'org-a',
        organization: { creatorUserId: 'new-creator' },
      });

    await h.service.create('member', 'project-a', 'Heartbeat', 10, 60);

    expect(h.prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(h.entitlements.lockUsers).toHaveBeenNthCalledWith(1, h.tx, [
      'old-creator',
    ]);
    expect(h.entitlements.lockUsers).toHaveBeenNthCalledWith(2, h.tx, [
      'new-creator',
    ]);
    expect(h.entitlements.forUser).toHaveBeenCalledTimes(1);
    expect(h.entitlements.forUser).toHaveBeenCalledWith(h.tx, 'new-creator');
    expect(h.tx.check.create).toHaveBeenCalledTimes(1);
  });

  it('validates a shortened edit against the creator account without adding a check', async () => {
    const h = harness();
    Object.assign(h.tx.check, {
      findUnique: jest.fn().mockResolvedValue({
        id: 'check',
        name: 'Check',
        slug: 'check',
        type: 'HTTP',
        projectId: 'project-a',
        project: {
          organizationId: 'org-a',
          organization: { creatorUserId: 'creator' },
        },
        target: 'https://example.com',
        intervalSeconds: 300,
        timeoutMs: 5000,
        method: 'GET',
        expectedStatus: 200,
        periodSeconds: null,
        schedule: null,
        tz: null,
        pingSlug: null,
      }),
      update: jest.fn().mockResolvedValue({ id: 'check' }),
    });

    await updateWithProjectBinding(h.service, 'member', 'check', 'project-a', {
      intervalSeconds: 60,
    });

    expect(h.tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(h.entitlements.forUser).toHaveBeenCalledWith(h.tx, 'creator');
    expect(h.entitlements.assertInterval).toHaveBeenCalledWith(account, 60);
    expect(h.entitlements.assertCanAddCheck).not.toHaveBeenCalled();
  });

  it('rejects an update when the locked check moved after project authorization', async () => {
    const h = harness();
    const sourceCheck = {
      id: 'check',
      name: 'Check',
      slug: 'check',
      type: 'HTTP',
      projectId: 'project-a',
      project: {
        organizationId: 'org-a',
        organization: { creatorUserId: 'creator' },
      },
      target: 'https://example.com',
      intervalSeconds: 300,
      timeoutMs: 5000,
      method: 'GET',
      expectedStatus: 200,
      periodSeconds: null,
      schedule: null,
      tz: null,
      pingSlug: null,
    };
    const movedCheck = {
      ...sourceCheck,
      projectId: 'project-b',
      project: {
        organizationId: 'org-b',
        organization: { creatorUserId: 'creator' },
      },
    };
    Object.assign(h.tx.check, {
      findUnique: jest
        .fn()
        .mockResolvedValueOnce(sourceCheck)
        .mockResolvedValueOnce(movedCheck),
      update: jest.fn().mockResolvedValue(movedCheck),
    });

    await expect(
      updateWithProjectBinding(h.service, 'member', 'check', 'project-a', {
        name: 'Stale rename',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(h.tx.check.update).not.toHaveBeenCalled();
  });
});

describe('ChecksService project-bound status/delete mutations', () => {
  it('rejects an intermediate initial project before taking its creator lock', async () => {
    const h = creatorStableMutationHarness();
    const intermediateCheck = {
      ...movingCheck,
      projectId: destinationProject.id,
      project: destinationProject,
    };
    h.tx.check.findUnique.mockResolvedValue(intermediateCheck);
    h.tx.project.findUnique.mockResolvedValue(destinationProject);

    await expect(
      mutationWithProjectBinding(
        h.service,
        'pause',
        'owner',
        movingCheck.id,
        sourceProject.id,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(h.entitlements.lockUsers).not.toHaveBeenCalled();
    expect(h.tx.$queryRaw).not.toHaveBeenCalled();
    expect(h.tx.check.update).not.toHaveBeenCalled();
  });

  it.each(['pause', 'resume', 'delete'] as const)(
    'orders %s locks as creator, check, then membership',
    async (mutation) => {
      const h = creatorStableMutationHarness();

      await mutationWithProjectBinding(
        h.service,
        mutation,
        'owner',
        movingCheck.id,
        sourceProject.id,
      );

      expect(h.entitlements.lockUsers).toHaveBeenCalledWith(h.tx, [
        'creator-source',
      ]);
      expect(h.order).toEqual([
        'check:initial',
        'lock:creator',
        'project:stable',
        'lock:check',
        'check:fresh',
        'lock:membership',
        'membership',
        'mutation',
      ]);
    },
  );

  it('retries pause from the initial read when the creator changes', async () => {
    const h = creatorStableMutationHarness();
    const oldCreatorCheck = {
      ...movingCheck,
      project: {
        ...sourceProject,
        organization: { creatorUserId: 'creator-old' },
      },
    };
    h.tx.check.findUnique
      .mockResolvedValueOnce(oldCreatorCheck)
      .mockResolvedValueOnce(movingCheck)
      .mockResolvedValueOnce(movingCheck);

    await mutationWithProjectBinding(
      h.service,
      'pause',
      'owner',
      movingCheck.id,
      sourceProject.id,
    );

    expect(h.prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(h.entitlements.lockUsers).toHaveBeenNthCalledWith(1, h.tx, [
      'creator-old',
    ]);
    expect(h.entitlements.lockUsers).toHaveBeenNthCalledWith(2, h.tx, [
      'creator-source',
    ]);
    expect(h.tx.check.update).toHaveBeenCalledTimes(1);
  });

  it.each(['pause', 'resume', 'delete'] as const)(
    'rejects %s when the locked check no longer belongs to the authorized project',
    async (mutation) => {
      const h = staleMutationHarness();

      await expect(
        mutationWithProjectBinding(
          h.service,
          mutation,
          'owner',
          movingCheck.id,
          sourceProject.id,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(h.tx.check.update).not.toHaveBeenCalled();
      expect(h.tx.check.delete).not.toHaveBeenCalled();
    },
  );
});

describe('ChecksService move', () => {
  it('moves a check in one creator-stable transaction', async () => {
    const h = moveHarness();

    const result = await h.service.move(
      'acting-owner',
      movingCheck.id,
      destinationProject.id,
    );

    expect(h.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(h.entitlements.lockUsers).toHaveBeenCalledWith(h.tx, [
      'creator-source',
      'creator-destination',
    ]);
    expect(h.entitlements.forUser).toHaveBeenCalledWith(
      h.tx,
      'creator-destination',
    );
    expect(h.entitlements.assertCanAddCheck).toHaveBeenCalledWith(
      destinationAccount,
    );
    expect(h.tx.check.update).toHaveBeenCalledWith({
      where: { id: movingCheck.id },
      data: { projectId: destinationProject.id },
    });
    expect(result).toEqual(
      expect.objectContaining({
        id: movingCheck.id,
        projectId: destinationProject.id,
      }),
    );
  });

  it('removes only the moving check from source status pages', async () => {
    const h = moveHarness();

    await h.service.move('acting-owner', movingCheck.id, destinationProject.id);

    expect(h.tx.statusPage.findMany).toHaveBeenCalledWith({
      where: {
        projectId: sourceProject.id,
        checkIds: { has: movingCheck.id },
      },
      select: { id: true, checkIds: true },
    });
    expect(h.tx.statusPage.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'page-1' },
      data: { checkIds: ['check-2'] },
    });
    expect(h.tx.statusPage.update).toHaveBeenNthCalledWith(2, {
      where: { id: 'page-2' },
      data: { checkIds: [] },
    });
  });

  it('deletes source channel exclusions immediately before changing projects', async () => {
    const h = moveHarness();

    await h.service.move('acting-owner', movingCheck.id, destinationProject.id);

    expect(h.tx.checkChannelExclusion.deleteMany).toHaveBeenCalledWith({
      where: { checkId: movingCheck.id },
    });
    expect(h.order.slice(-2)).toEqual([
      'checkChannelExclusion:deleteMany',
      'check:update',
    ]);
  });

  it('preserves ping identity, paused status, and below-floor cadence', async () => {
    const h = moveHarness();

    const result = await h.service.move(
      'acting-owner',
      movingCheck.id,
      destinationProject.id,
    );

    expect(result).toEqual(
      expect.objectContaining({
        pingSlug: 'stable-ping',
        status: 'PAUSED',
        periodSeconds: 30,
      }),
    );
    expect(h.tx.check.update).toHaveBeenCalledWith({
      where: { id: movingCheck.id },
      data: { projectId: destinationProject.id },
    });
    expect(h.entitlements.assertInterval).not.toHaveBeenCalled();
  });

  it.each([
    ['ADMIN', 'OWNER', 'source'],
    ['MEMBER', 'OWNER', 'source'],
    ['OWNER', 'ADMIN', 'destination'],
    ['OWNER', 'MEMBER', 'destination'],
  ])(
    'rejects %s/%s roles when the acting user is not OWNER in the %s organization',
    async (sourceRole, destinationRole) => {
      const h = moveHarness();
      h.roles[sourceProject.organizationId] = sourceRole;
      h.roles[destinationProject.organizationId] = destinationRole;

      await expect(
        h.service.move('acting-owner', movingCheck.id, destinationProject.id),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(h.tx.statusPage.update).not.toHaveBeenCalled();
      expect(h.tx.check.update).not.toHaveBeenCalled();
    },
  );

  it('locks and reads each OWNER membership inside the transaction', async () => {
    const h = moveHarness();

    await h.service.move('acting-owner', movingCheck.id, destinationProject.id);

    expect(h.tx.membership.findUnique).toHaveBeenNthCalledWith(1, {
      where: {
        userId_organizationId: {
          userId: 'acting-owner',
          organizationId: sourceProject.organizationId,
        },
      },
      select: { role: true },
    });
    expect(h.tx.membership.findUnique).toHaveBeenNthCalledWith(2, {
      where: {
        userId_organizationId: {
          userId: 'acting-owner',
          organizationId: destinationProject.organizationId,
        },
      },
      select: { role: true },
    });
  });

  it('rejects a move to the current project without side effects', async () => {
    const h = moveHarness();

    await expect(
      h.service.move('acting-owner', movingCheck.id, sourceProject.id),
    ).rejects.toThrow('already in the destination organization');

    expect(h.entitlements.lockUsers).not.toHaveBeenCalled();
    expect(h.tx.statusPage.update).not.toHaveBeenCalled();
    expect(h.tx.check.update).not.toHaveBeenCalled();
  });

  it('rejects a move to another project in the same organization', async () => {
    const h = moveHarness();

    await expect(
      h.service.move('acting-owner', movingCheck.id, 'project-same-org'),
    ).rejects.toThrow('already in the destination organization');

    expect(h.entitlements.lockUsers).not.toHaveBeenCalled();
    expect(h.tx.statusPage.update).not.toHaveBeenCalled();
    expect(h.tx.check.update).not.toHaveBeenCalled();
  });

  it('rejects a destination slug collision without side effects', async () => {
    const h = moveHarness();
    h.tx.check.findFirst.mockResolvedValue({ id: 'existing-check' });

    await expect(
      h.service.move('acting-owner', movingCheck.id, destinationProject.id),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(h.entitlements.forUser).not.toHaveBeenCalled();
    expect(h.tx.statusPage.update).not.toHaveBeenCalled();
    expect(h.tx.check.update).not.toHaveBeenCalled();
  });

  it('checks destination quota before any mutation and rolls back on rejection', async () => {
    const h = moveHarness();
    h.entitlements.assertCanAddCheck.mockImplementation(() => {
      h.order.push('entitlements:assertCanAddCheck');
      throw new ForbiddenException('Destination account is full');
    });

    await expect(
      h.service.move('acting-owner', movingCheck.id, destinationProject.id),
    ).rejects.toThrow('Destination account is full');

    expect(h.order).toContain('entitlements:assertCanAddCheck');
    expect(h.order).not.toContain('lock:status-pages');
    expect(h.tx.statusPage.update).not.toHaveBeenCalled();
    expect(h.tx.check.update).not.toHaveBeenCalled();
  });

  it('skips quota validation when both organizations share a creator', async () => {
    const h = moveHarness();
    h.projects[destinationProject.id] = {
      ...destinationProject,
      organization: { creatorUserId: 'creator-source' },
    };

    await h.service.move('acting-owner', movingCheck.id, destinationProject.id);

    expect(h.entitlements.lockUsers).toHaveBeenCalledWith(h.tx, [
      'creator-source',
      'creator-source',
    ]);
    expect(h.entitlements.forUser).not.toHaveBeenCalled();
    expect(h.entitlements.assertCanAddCheck).not.toHaveBeenCalled();
    expect(h.tx.check.update).toHaveBeenCalledTimes(1);
  });

  it('retries the whole transaction when the source creator changes', async () => {
    const h = moveHarness();
    const oldCheck = {
      ...movingCheck,
      project: {
        ...sourceProject,
        organization: { creatorUserId: 'creator-source-old' },
      },
    };
    const stableCheck = {
      ...movingCheck,
      project: {
        ...sourceProject,
        organization: { creatorUserId: 'creator-source-new' },
      },
    };
    h.tx.check.findUnique
      .mockResolvedValueOnce(oldCheck)
      .mockResolvedValueOnce(stableCheck)
      .mockResolvedValue(stableCheck);

    await h.service.move('acting-owner', movingCheck.id, destinationProject.id);

    expect(h.prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(h.entitlements.lockUsers).toHaveBeenNthCalledWith(1, h.tx, [
      'creator-source-old',
      'creator-destination',
    ]);
    expect(h.entitlements.lockUsers).toHaveBeenNthCalledWith(2, h.tx, [
      'creator-source-new',
      'creator-destination',
    ]);
    expect(h.tx.check.update).toHaveBeenCalledTimes(1);
  });

  it('retries the whole transaction when the destination creator changes', async () => {
    const h = moveHarness();
    const oldDestination = {
      ...destinationProject,
      organization: { creatorUserId: 'creator-destination-old' },
    };
    const stableDestination = {
      ...destinationProject,
      organization: { creatorUserId: 'creator-destination-new' },
    };
    h.tx.project.findUnique
      .mockResolvedValueOnce(oldDestination)
      .mockResolvedValueOnce(stableDestination)
      .mockResolvedValue(stableDestination);

    await h.service.move('acting-owner', movingCheck.id, destinationProject.id);

    expect(h.prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(h.entitlements.lockUsers).toHaveBeenNthCalledWith(1, h.tx, [
      'creator-source',
      'creator-destination-old',
    ]);
    expect(h.entitlements.lockUsers).toHaveBeenNthCalledWith(2, h.tx, [
      'creator-source',
      'creator-destination-new',
    ]);
    expect(h.tx.check.update).toHaveBeenCalledTimes(1);
  });

  it('translates a concurrent destination slug P2002 into a conflict', async () => {
    const h = moveHarness();
    h.tx.check.update.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { target: ['project_id', 'slug'] },
      }),
    );

    await expect(
      h.service.move('acting-owner', movingCheck.id, destinationProject.id),
    ).rejects.toThrow(
      'A check with this slug already exists in the destination organization',
    );
  });

  it('rejects a missing check before mutation', async () => {
    const h = moveHarness();
    h.tx.check.findUnique.mockResolvedValue(null);

    await expect(
      h.service.move('acting-owner', 'missing-check', destinationProject.id),
    ).rejects.toThrow('Check not found');
    expect(h.tx.check.update).not.toHaveBeenCalled();
  });

  it('rejects a missing destination before mutation', async () => {
    const h = moveHarness();
    h.tx.project.findUnique.mockResolvedValue(null);

    await expect(
      h.service.move('acting-owner', movingCheck.id, 'missing-project'),
    ).rejects.toThrow('Destination organization not found');
    expect(h.tx.check.update).not.toHaveBeenCalled();
  });

  it('uses a stable lock-and-validation order before any writes', async () => {
    const h = moveHarness();

    await h.service.move('acting-owner', movingCheck.id, destinationProject.id);

    expect(h.order).toEqual([
      'check:findUnique',
      `project:${destinationProject.id}`,
      'lock:creators',
      'lock:check',
      'check:findUnique',
      `project:${destinationProject.id}`,
      `lock:membership:${sourceProject.organizationId}`,
      `membership:${sourceProject.organizationId}`,
      `lock:membership:${destinationProject.organizationId}`,
      `membership:${destinationProject.organizationId}`,
      'check:collision',
      'entitlements:destination',
      'entitlements:assertCanAddCheck',
      'lock:project-coordination',
      'lock:status-pages',
      'statusPage:findMany',
      'statusPage:update:page-1',
      'statusPage:update:page-2',
      'checkChannelExclusion:deleteMany',
      'check:update',
    ]);
  });

  it('makes a repeated move fail safely without a second mutation', async () => {
    const h = moveHarness();

    await h.service.move('acting-owner', movingCheck.id, destinationProject.id);
    await expect(
      h.service.move('acting-owner', movingCheck.id, destinationProject.id),
    ).rejects.toThrow('already in the destination organization');

    expect(h.prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(h.tx.check.update).toHaveBeenCalledTimes(1);
    expect(h.tx.statusPage.update).toHaveBeenCalledTimes(2);
  });
});

describe('ChecksService evidence', () => {
  it('returns at most 20 events without error or sourceIp', async () => {
    const h = readHarness();
    const prismaWithEvents = h.prisma as unknown as {
      checkEvent: { findMany: jest.Mock };
    };
    prismaWithEvents.checkEvent = {
      findMany: jest.fn().mockResolvedValue([
        {
          timestamp: new Date('2026-11-04T09:00:00Z'),
          status: 'DOWN',
          responseTimeMs: 12,
          statusCode: 503,
        },
      ]),
    };

    const authorize = jest.fn();

    const evidence = await h.service.evidence('member', 'check-1', authorize);

    expect(authorize).toHaveBeenCalledWith('project-a');

    expect(prismaWithEvents.checkEvent.findMany).toHaveBeenCalledWith({
      where: { checkId: 'check-1' },
      orderBy: { timestamp: 'desc' },
      take: 20,
      select: {
        timestamp: true,
        status: true,
        responseTimeMs: true,
        statusCode: true,
      },
    });
    expect(evidence.id).toBe('check-1');
    expect(evidence.events).toEqual([
      {
        timestamp: new Date('2026-11-04T09:00:00Z'),
        status: 'DOWN',
        responseTimeMs: 12,
        statusCode: 503,
      },
    ]);
    expect(JSON.stringify(evidence)).not.toMatch(/error|sourceIp|target/);
  });

  it('throws NotFoundException outside the user memberships', async () => {
    const h = readHarness();
    h.prisma.membership.findUnique.mockResolvedValue(null);
    await expect(
      h.service.evidence('stranger', 'check-1', jest.fn()),
    ).rejects.toThrow(NotFoundException);
  });

  it('reads no events when authorize refuses the check', async () => {
    const h = readHarness();
    const findMany = jest.fn();
    (h.prisma as unknown as { checkEvent: unknown }).checkEvent = { findMany };
    const authorize = jest.fn(() => {
      throw new ForbiddenException();
    });

    await expect(
      h.service.evidence('member', 'check-1', authorize),
    ).rejects.toThrow(ForbiddenException);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('requires an authorize callback', () => {
    const h = readHarness();
    // Type-level: no caller may skip requireCheckAccess.
    const call = () =>
      // @ts-expect-error authorize is required
      h.service.evidence('member', 'check-1');
    expect(call).toBeInstanceOf(Function);
  });
});
