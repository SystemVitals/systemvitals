import { describe, it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { OAUTH_TOOL_NAMES } from "../src/account-tools.js";
import type { Credential } from "../src/credential.js";
import type { Gql } from "../src/gql.js";
import { buildServer } from "../src/server.js";
import {
  EMAIL_VERIFICATION_TOOL_ALLOWLIST,
  LEGACY_PROJECT_TOOL_ALLOWLIST,
  emailVerificationLifecycleToolNames,
  legacyProjectToolNames,
} from "./email-verification-tool-boundary.js";

// ---------------------------------------------------------------------------
// Minimal fake gql — not called by buildServer itself, but required to
// construct the server (the gql is injected into each tool's handler closure).
// ---------------------------------------------------------------------------
function credentialGql(credential: Record<string, unknown>): Gql {
  return async () => ({ apiCredential: credential });
}

const SESSION_TOOL_NAMES = [
  "create_active_check",
  "create_channel",
  "create_heartbeat_check",
  "create_organization",
  "delete_channel",
  "delete_check",
  "delete_organization",
  "get_check",
  "invite_member",
  "leave_organization",
  "list_channels",
  "list_checks",
  "list_members",
  "list_organizations",
  "list_projects",
  "pause_check",
  "regenerate_ping_key",
  "remove_member",
  "resend_email_channel_verification",
  "resume_check",
  "revoke_invite",
  "set_check_channel_enabled",
  "transfer_organization_creatorship",
  "update_check",
  "update_member_role",
  "update_organization",
] as const;

const SCOPED_CHECK_TOOL_NAMES = [
  "create_active_check",
  "create_heartbeat_check",
  "delete_check",
  "get_check",
  "list_checks",
  "pause_check",
  "resume_check",
  "set_check_channel_enabled",
  "update_check",
] as const;

describe("buildServer", () => {
  it("tells agents to follow a check's agent instructions", async () => {
    const { server } = await buildServer(
      credentialGql({
        authKind: "session",
        credentialMode: "SESSION",
        capabilities: [],
        organizationId: null,
        organizationName: null,
        projectId: null,
        projectName: null,
      }),
    );
    const client = new Client({ name: "server-test", version: "0.1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const instructions = client.getInstructions() ?? "";
      expect(instructions).toContain("get_check");
      expect(instructions).toContain("agent instructions");
    } finally {
      await client.close();
    }
  });

  it("fetches the credential once and registers every tool for a session", async () => {
    let calls = 0;
    const gql: Gql = async () => {
      calls += 1;
      return {
        apiCredential: {
          authKind: "session",
          credentialMode: "SESSION",
          capabilities: [],
          organizationId: null,
          organizationName: null,
          projectId: null,
          projectName: null,
        },
      };
    };
    const { toolNames } = await buildServer(gql);

    expect(calls).toBe(1);
    expect(toolNames).toHaveLength(26);
    expect([...toolNames].sort()).toEqual(SESSION_TOOL_NAMES);
    expect(emailVerificationLifecycleToolNames(toolNames)).toEqual(
      EMAIL_VERIFICATION_TOOL_ALLOWLIST,
    );
    expect(legacyProjectToolNames(toolNames)).toEqual(
      LEGACY_PROJECT_TOOL_ALLOWLIST,
    );
  });

  it("registers the full catalog, including email verification resend, for a legacy broad token", async () => {
    const { toolNames } = await buildServer(
      credentialGql({
        authKind: "api-token",
        credentialMode: "LEGACY_BROAD",
        capabilities: ["checks:read", "checks:write"],
        organizationId: null,
        organizationName: null,
        projectId: null,
        projectName: null,
      }),
    );

    expect(toolNames).toHaveLength(26);
    expect([...toolNames].sort()).toEqual(SESSION_TOOL_NAMES);
    expect(emailVerificationLifecycleToolNames(toolNames)).toEqual(
      EMAIL_VERIFICATION_TOOL_ALLOWLIST,
    );
    expect(legacyProjectToolNames(toolNames)).toEqual(
      LEGACY_PROJECT_TOOL_ALLOWLIST,
    );
  });

  it("registers exactly the scoped read tools for a read-only token", async () => {
    const { toolNames } = await buildServer(
      credentialGql({
        authKind: "api-token",
        credentialMode: "PROJECT_SCOPED",
        capabilities: ["checks:read"],
        organizationId: null,
        organizationName: null,
        projectId: "project-1",
        projectName: "Production",
      }),
    );

    expect(toolNames).toEqual(["list_checks", "get_check"]);
  });

  it("registers exactly the nine check tools for a full scoped credential", async () => {
    const { toolNames } = await buildServer(
      credentialGql({
        authKind: "api-token",
        credentialMode: "PROJECT_SCOPED",
        capabilities: ["checks:read", "checks:write"],
        organizationId: "organization-1",
        organizationName: "Acme",
        projectId: null,
        projectName: null,
      }),
    );

    expect(toolNames).toHaveLength(9);
    expect([...toolNames].sort()).toEqual(SCOPED_CHECK_TOOL_NAMES);
  });

  it("fails startup clearly for an unbound full explicit scoped credential", async () => {
    await expect(
      buildServer(
        credentialGql({
          authKind: "api-token",
          credentialMode: "PROJECT_SCOPED",
          capabilities: ["checks:read", "checks:write"],
          organizationId: null,
          organizationName: null,
          projectId: null,
          projectName: null,
        }),
      ),
    ).rejects.toThrow(
      "Scoped API credential reports check capabilities but has no organization workspace ID.",
    );
  });

  describe("tool titles and annotations", () => {
    const base = {
      organizationId: null,
      organizationName: null,
      projectId: null,
      projectName: null,
    };
    const fixtures: Record<string, Record<string, unknown>> = {
      SESSION: { ...base, authKind: "session", credentialMode: "SESSION", capabilities: [] },
      ACCOUNT: {
        ...base,
        authKind: "api-token",
        credentialMode: "ACCOUNT",
        capabilities: ["account:manage"],
      },
      PROJECT_SCOPED: {
        ...base,
        authKind: "api-token",
        credentialMode: "PROJECT_SCOPED",
        capabilities: ["checks:read", "checks:write"],
        organizationId: "organization-1",
      },
      OAUTH: {
        ...base,
        authKind: "oauth",
        credentialMode: "OAUTH",
        capabilities: ["health:read"],
      },
    };

    async function listTools(credential: Record<string, unknown>) {
      const { server } = await buildServer(credentialGql(credential));
      const client = new Client({ name: "server-test", version: "0.1.0" });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      try {
        return (await client.listTools()).tools;
      } finally {
        await client.close();
      }
    }

    it.each(Object.keys(fixtures))(
      "every tool in %s mode has a title and annotations",
      async (mode) => {
        const listed = await listTools(fixtures[mode]);
        expect(listed.length).toBeGreaterThan(0);
        for (const tool of listed) {
          expect(tool.title?.length, tool.name).toBeGreaterThan(0);
          expect(tool.annotations?.title, tool.name).toBe(tool.title);
          expect(typeof tool.annotations?.readOnlyHint, tool.name).toBe("boolean");
          expect(typeof tool.annotations?.destructiveHint, tool.name).toBe("boolean");
          expect(tool.annotations?.openWorldHint, tool.name).toBe(false);
        }
      },
    );

    it("lists exactly the read-only OAuth tools", async () => {
      const listed = await listTools(fixtures.OAUTH);
      expect(listed.map((tool) => tool.name).sort()).toEqual(
        [...OAUTH_TOOL_NAMES].sort(),
      );
      for (const tool of listed) {
        expect(tool.annotations?.readOnlyHint).toBe(true);
        expect(tool.annotations?.destructiveHint).toBe(false);
      }
    });

    it("reuses a verified credential without a second discovery", async () => {
      const calls: string[] = [];
      const gql: Gql = async (query) => {
        calls.push(query);
        return {};
      };
      const { toolNames } = await buildServer(
        gql,
        new Set(OAUTH_TOOL_NAMES),
        fixtures.OAUTH as unknown as Credential,
      );
      expect(toolNames).toEqual([...OAUTH_TOOL_NAMES]);
      expect(calls).toEqual([]);
    });

    it("includes get_health_overview for ACCOUNT credentials", async () => {
      const listed = await listTools(fixtures.ACCOUNT);
      expect(listed.map((tool) => tool.name)).toContain("get_health_overview");
    });

    it("mentions get_health_overview in the instructions", async () => {
      const { SERVER_INSTRUCTIONS } = await import("../src/server.js");
      expect(SERVER_INSTRUCTIONS).toContain("get_health_overview");
    });
  });
});
