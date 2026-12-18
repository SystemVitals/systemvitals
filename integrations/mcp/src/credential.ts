import type { Gql } from "./gql.js";
import { tools, type ToolDef } from "./tools.js";
import { accountTools, OAUTH_TOOL_NAMES } from './account-tools.js';

export type Credential = {
  authKind: "session" | "api-token" | "oauth";
  credentialMode: "SESSION" | "LEGACY_BROAD" | "PROJECT_SCOPED" | "ACCOUNT" | "OAUTH";
  capabilities: readonly string[];
  organizationId: string | null;
  organizationName: string | null;
  projectId: string | null;
  projectName: string | null;
};

interface ApiCredentialResponse {
  apiCredential: Credential;
}

interface LegacyApiCredentialResponse {
  apiCredential: Omit<Credential, "organizationId" | "organizationName">;
}

const READ_TOOLS = ["list_checks", "get_check"] as const;
const WRITE_TOOLS = [
  "create_heartbeat_check",
  "create_active_check",
  "update_check",
  "pause_check",
  "resume_check",
  "delete_check",
  "set_check_channel_enabled",
] as const;

const CANONICAL_CREDENTIAL_QUERY = `query ApiCredential {
  apiCredential {
    authKind
    credentialMode
    capabilities
    organizationId
    organizationName
    projectId
    projectName
  }
}`;

const LEGACY_CREDENTIAL_QUERY = `query LegacyApiCredential {
  apiCredential {
    authKind
    credentialMode
    capabilities
    projectId
    projectName
  }
}`;

function isUnknownOrganizationCredentialField(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  return ["organizationId", "organizationName"].some((field) =>
    error.message.startsWith(
      `Cannot query field "${field}" on type "ApiCredential"`,
    ),
  );
}

export async function fetchCredential(gql: Gql): Promise<Credential> {
  try {
    const data = await gql(CANONICAL_CREDENTIAL_QUERY);
    return (data as unknown as ApiCredentialResponse).apiCredential;
  } catch (error) {
    if (!isUnknownOrganizationCredentialField(error)) {
      throw error;
    }
    const data = await gql(LEGACY_CREDENTIAL_QUERY);
    const legacyCredential = (data as unknown as LegacyApiCredentialResponse)
      .apiCredential;
    return {
      ...legacyCredential,
      organizationId: null,
      organizationName: null,
    };
  }
}

export function toolsForCredential(
  credential: Credential,
): readonly ToolDef[] {
  if (credential.credentialMode === 'OAUTH') {
    if (credential.authKind !== 'oauth' ||
      credential.capabilities.length !== 1 ||
      credential.capabilities[0] !== 'health:read' ||
      credential.organizationId !== null || credential.projectId !== null) {
      throw new Error('Invalid OAuth credential metadata.');
    }
    return OAUTH_TOOL_NAMES.map((name) => {
      const definition = accountTools.find((tool) => tool.name === name);
      if (!definition) throw new Error(`MCP tool definition missing: ${name}`);
      return definition;
    });
  }
  if (credential.credentialMode === 'ACCOUNT') {
    if (credential.authKind !== 'api-token' ||
      !credential.capabilities.includes('account:manage') ||
      credential.organizationId !== null || credential.projectId !== null) {
      throw new Error('Invalid account API credential metadata.');
    }
    return [...tools, ...accountTools];
  }
  if (
    credential.credentialMode === "SESSION" ||
    credential.credentialMode === "LEGACY_BROAD"
  ) {
    return tools;
  }

  const workspaceSelector =
    credential.organizationId !== null
      ? { organizationId: credential.organizationId }
      : credential.projectId !== null
        ? { projectId: credential.projectId }
        : null;

  if (workspaceSelector === null) {
    throw new Error(
      "Scoped API credential reports check capabilities but has no organization workspace ID.",
    );
  }

  const names = new Set<string>();
  if (credential.capabilities.includes("checks:read")) {
    for (const name of READ_TOOLS) names.add(name);
  }
  if (credential.capabilities.includes("checks:write")) {
    for (const name of WRITE_TOOLS) names.add(name);
  }

  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  return [...names].map((name) => {
    const definition = byName.get(name);
    if (!definition) throw new Error(`MCP tool definition missing: ${name}`);
    const {
      organizationId: _organizationId,
      projectId: _projectId,
      ...inputSchema
    } = definition.inputSchema;
    return {
      ...definition,
      inputSchema,
      handler: (args, gql) => {
        const {
          organizationId: _callerOrganizationId,
          projectId: _callerProjectId,
          ...resourceArgs
        } = args;
        return definition.handler(
          { ...resourceArgs, ...workspaceSelector },
          gql,
        );
      },
    };
  });
}
