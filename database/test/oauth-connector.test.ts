import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../src/index";

const prisma = new PrismaClient();
const createdUserIds: string[] = [];

const createUser = async () => {
  const user = await prisma.user.create({
    data: {
      email: `oauth-connector-${randomUUID()}@systemvitals.com`,
      passwordHash: "x",
    },
  });
  createdUserIds.push(user.id);
  return user;
};

const grantData = (userId: string) => ({
  userId,
  clientId: "https://claude.ai/client",
  clientName: "Claude",
  clientHost: "claude.ai",
  scope: "health:read",
  resource: "https://mcp.systemvitals.link/mcp",
});

describe("OAuth connector tables", () => {
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await prisma.$disconnect();
  });

  it("deleting a user cascades grants, tokens and requests", async () => {
    const user = await createUser();
    const grant = await prisma.oAuthGrant.create({
      data: {
        ...grantData(user.id),
        tokens: {
          create: [
            {
              kind: "ACCESS",
              tokenHash: randomUUID(),
              expiresAt: new Date("2030-01-01T00:00:00.000Z"),
            },
            {
              kind: "REFRESH",
              tokenHash: randomUUID(),
              expiresAt: new Date("2030-02-01T00:00:00.000Z"),
            },
          ],
        },
      },
    });
    const request = await prisma.oAuthAuthorizationRequest.create({
      data: {
        id: randomUUID(),
        bindingHash: "binding",
        clientId: "https://claude.ai/client",
        clientName: "Claude",
        clientHost: "claude.ai",
        redirectUri: "https://claude.ai/api/mcp/auth_callback",
        state: "state",
        codeChallenge: "challenge",
        scope: "health:read",
        resource: "https://mcp.systemvitals.link/mcp",
        expiresAt: new Date("2030-01-01T00:00:00.000Z"),
        userId: user.id,
      },
    });

    const count = async () => ({
      grants: await prisma.oAuthGrant.count({ where: { id: grant.id } }),
      tokens: await prisma.oAuthToken.count({ where: { grantId: grant.id } }),
      requests: await prisma.oAuthAuthorizationRequest.count({
        where: { id: request.id },
      }),
    });
    expect(await count()).toEqual({ grants: 1, tokens: 2, requests: 1 });

    await prisma.user.delete({ where: { id: user.id } });

    expect(await count()).toEqual({ grants: 0, tokens: 0, requests: 0 });
  });

  it("token hashes are unique", async () => {
    const user = await createUser();
    const grant = await prisma.oAuthGrant.create({ data: grantData(user.id) });
    const tokenHash = randomUUID();
    const data = {
      grantId: grant.id,
      kind: "ACCESS" as const,
      tokenHash,
      expiresAt: new Date("2030-01-01T00:00:00.000Z"),
    };
    await prisma.oAuthToken.create({ data });

    await expect(prisma.oAuthToken.create({ data })).rejects.toMatchObject({
      code: "P2002",
    });
  });
});
