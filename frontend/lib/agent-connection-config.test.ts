import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import {
  generateAgentConnectionConfig,
  type AgentClient,
} from "./agent-connection-config";

const input = {
  organizationName: "Production checks",
  apiUrl: "https://api.systemvitals.example/graphql",
  token: "svt_secret",
  organizationId: "org_123",
};

describe("generateAgentConnectionConfig", () => {
  it.each(['SystemVitals account', 'Produção principal', 'workspace', '東京', ''])
  ('uses a valid Claude MCP server name for %s', (organizationName) => {
    const result = generateAgentConnectionConfig({ ...input, organizationName, client: 'claude-code' });
    const serverName = result.split('\n').find(line => line.startsWith('claude mcp add '))!.split(' ')[3].replaceAll("'", '');
    expect(serverName).toMatch(/^systemvitals(?:-[a-z0-9_-]+)?$/);
  });
  it.each<[AgentClient, string]>([
    [
      "claude-code",
      `read -rsp 'SystemVitals API token: ' SYSTEMVITALS_API_TOKEN
printf '\\n'
claude mcp add 'systemvitals-production-checks' --env 'SYSTEMVITALS_API_URL=https://api.systemvitals.example/graphql' --env "SYSTEMVITALS_API_TOKEN=$SYSTEMVITALS_API_TOKEN" -- systemvitals-mcp
unset SYSTEMVITALS_API_TOKEN`,
    ],
    [
      "codex",
      `[mcp_servers."Production checks"]
command = "systemvitals-mcp"
env = { SYSTEMVITALS_API_URL = "https://api.systemvitals.example/graphql", SYSTEMVITALS_API_TOKEN = "svt_secret" }`,
    ],
    [
      "cursor",
      `{
  "mcpServers": {
    "Production checks": {
      "command": "systemvitals-mcp",
      "env": {
        "SYSTEMVITALS_API_URL": "https://api.systemvitals.example/graphql",
        "SYSTEMVITALS_API_TOKEN": "svt_secret"
      }
    }
  }
}`,
    ],
    [
      "universal",
      `{
  "mcpServers": {
    "Production checks": {
      "command": "systemvitals-mcp",
      "env": {
        "SYSTEMVITALS_API_URL": "https://api.systemvitals.example/graphql",
        "SYSTEMVITALS_API_TOKEN": "svt_secret"
      }
    }
  }
}`,
    ],
    [
      "graphql",
      `read -rsp 'SystemVitals API token: ' SYSTEMVITALS_API_TOKEN
printf '\\n'
curl --request POST 'https://api.systemvitals.example/graphql' \\
  --header "Authorization: Bearer $SYSTEMVITALS_API_TOKEN" \\
  --header 'Content-Type: application/json' \\
  --data-raw '{"query":"mutation CreateHeartbeat($organizationId: ID!) { createCheck(organizationId: $organizationId, name: \\"agent-heartbeat\\", periodSeconds: 300, graceSeconds: 60) { id } }","variables":{"organizationId":"org_123"}}'
unset SYSTEMVITALS_API_TOKEN`,
    ],
  ])("generates the exact %s output", (client, expected) => {
    const result = generateAgentConnectionConfig({ client, ...input });
    expect(result).toBe(expected);
    if (client === "claude-code" || client === "graphql") {
      expect(result).not.toContain(input.token);
    }
  });

  it.each(["cursor", "universal"] as const)(
    "produces parseable %s JSON with adversarial values intact",
    (client) => {
      const adversarial = {
        client,
        organizationName: 'name "quoted"\nnext',
        apiUrl: "https://example.test/g?q=\"yes\"\nline",
        token: "svt_'\" $() `touch nope`\nsecret",
        organizationId: "organization ignored by MCP config",
      };

      const parsed = JSON.parse(generateAgentConnectionConfig(adversarial));

      expect(parsed).toEqual({
        mcpServers: {
          [adversarial.organizationName]: {
            command: "systemvitals-mcp",
            env: {
              SYSTEMVITALS_API_URL: adversarial.apiUrl,
              SYSTEMVITALS_API_TOKEN: adversarial.token,
            },
          },
        },
      });
    },
  );

  it("escapes Codex TOML strings and quoted table keys", () => {
    const result = generateAgentConnectionConfig({
      client: "codex",
      organizationName: 'prod"]\n[mcp_servers.injected',
      apiUrl: 'https://example.test/"quoted"\nline',
      token: 'svt_"quoted"\\backslash\nnext',
      organizationId: "unused",
    });

    expect(result).toBe(`[mcp_servers."prod\\"]\\n[mcp_servers.injected"]
command = "systemvitals-mcp"
env = { SYSTEMVITALS_API_URL = "https://example.test/\\"quoted\\"\\nline", SYSTEMVITALS_API_TOKEN = "svt_\\"quoted\\"\\\\backslash\\nnext" }`);
    expect(result).not.toContain("\n[mcp_servers.injected]");

    const parsed = JSON.parse(
      execFileSync(
        "python3",
        [
          "-c",
          "import json, sys, tomllib; print(json.dumps(tomllib.loads(sys.stdin.read())))",
        ],
        { input: result, encoding: "utf8" },
      ),
    );
    expect(parsed.mcp_servers['prod"]\n[mcp_servers.injected']).toEqual({
      command: "systemvitals-mcp",
      env: {
        SYSTEMVITALS_API_URL: 'https://example.test/"quoted"\nline',
        SYSTEMVITALS_API_TOKEN: 'svt_"quoted"\\backslash\nnext',
      },
    });
  });

  it("TOML-escapes disallowed controls and round-trips their values", () => {
    const controls = "\0\r\u001b\u007f";
    const result = generateAgentConnectionConfig({
      client: "codex",
      organizationName: `name${controls}`,
      apiUrl: `https://example.test/${controls}`,
      token: `svt_${controls}`,
      organizationId: "unused",
    });

    expect(result).toContain(
      '"name\\u0000\\r\\u001B\\u007F"',
    );
    expect(result).not.toContain("\0");
    expect(result).not.toContain("\u001b");
    expect(result).not.toContain("\u007f");

    const parsed = JSON.parse(
      execFileSync(
        "python3",
        [
          "-c",
          "import json, sys, tomllib; print(json.dumps(tomllib.loads(sys.stdin.read())))",
        ],
        { input: result, encoding: "utf8" },
      ),
    );
    expect(parsed.mcp_servers[`name${controls}`]).toEqual({
      command: "systemvitals-mcp",
      env: {
        SYSTEMVITALS_API_URL: `https://example.test/${controls}`,
        SYSTEMVITALS_API_TOKEN: `svt_${controls}`,
      },
    });
  });

  it.each([
    ["NUL", "\0"],
    ["CR", "\r"],
    ["ESC", "\u001b"],
    ["DEL", "\u007f"],
  ])("does not interpolate a token containing %s into shell output", (_name, control) => {
    const secret = `svt_private${control}do-not-print`;

    for (const client of ["claude-code", "graphql"] as const) {
      const result = generateAgentConnectionConfig({
        client,
        organizationName: "Production checks",
        apiUrl: "https://example.test/graphql",
        token: secret,
        organizationId: "org_123",
      });
      expect(result).not.toContain("svt_private");
      expect(result).not.toContain("do-not-print");
    }
  });

  it.each(["claude-code", "graphql"] as const)(
    "shell-quotes every %s user value as one inert argument",
    (client) => {
      const adversarial = {
        client,
        organizationName: "agent'; touch /tmp/systemvitals-injected; echo '",
        apiUrl: "https://example.test/' $(touch /tmp/systemvitals-injected)\nnext",
        token: "svt_'\"; touch /tmp/systemvitals-injected; # secret",
        organizationId: "organization_' $(touch /tmp/systemvitals-injected)\nnext",
      };
      const command = generateAgentConnectionConfig(adversarial);

      expect(() =>
        execFileSync("bash", ["-n"], { input: command, stdio: ["pipe", "pipe", "pipe"] }),
      ).not.toThrow();

      if (client === "claude-code") {
        const output = execFileSync(
          "bash",
          [
            "-c",
            `claude() { printf '%s\\0' "$@"; }
${command}
printf 'token-after=%s' "\${SYSTEMVITALS_API_TOKEN-unset}"`,
          ],
          { encoding: "utf8", input: `${adversarial.token}\n` },
        );
        const [argumentsOutput, tokenAfter] = output.split("token-after=");
        expect(argumentsOutput.replace(/^\n/, "").split("\0").slice(0, -1)).toEqual([
          "mcp",
          "add",
          "systemvitals-agent-touch-tmp-systemvitals-injected-echo",
          "--env",
          `SYSTEMVITALS_API_URL=${adversarial.apiUrl}`,
          "--env",
          `SYSTEMVITALS_API_TOKEN=${adversarial.token}`,
          "--",
          "systemvitals-mcp",
        ]);
        expect(tokenAfter).toBe("unset");
      } else {
        const output = execFileSync(
          "bash",
          [
            "-c",
            `curl() { printf '%s\\0' "$@"; }
${command}
printf 'token-after=%s' "\${SYSTEMVITALS_API_TOKEN-unset}"`,
          ],
          { encoding: "utf8", input: `${adversarial.token}\n` },
        );
        const [argumentsOutput, tokenAfter] = output.split("token-after=");
        const args = argumentsOutput.replace(/^\n/, "").split("\0").slice(0, -1);
        expect(args.slice(0, 6)).toEqual([
          "--request",
          "POST",
          adversarial.apiUrl,
          "--header",
          `Authorization: Bearer ${adversarial.token}`,
          "--header",
        ]);
        const body = JSON.parse(args.at(-1) ?? "");
        expect(body.variables).toEqual({ organizationId: adversarial.organizationId });
        expect(tokenAfter).toBe("unset");
      }
      expect(command).not.toContain(adversarial.token);
    },
  );

  it("never references a repository checkout or local MCP path", () => {
    for (const client of [
      "claude-code",
      "codex",
      "gemini",
      "cursor",
      "universal",
    ] satisfies AgentClient[]) {
      const result = generateAgentConnectionConfig({ client, ...input });
      expect(result).toContain("systemvitals-mcp");
      expect(result).not.toMatch(/integrations\/mcp|cli\/mcp|tsx/);
    }
  });

  it("does not expose the bound organization's internal ID in MCP configuration", () => {
    for (const client of [
      "claude-code",
      "codex",
      "gemini",
      "cursor",
      "universal",
    ] satisfies AgentClient[]) {
      const result = generateAgentConnectionConfig({ client, ...input });
      expect(result).not.toContain(input.organizationId);
      expect(result).not.toContain("SYSTEMVITALS_ORGANIZATION_ID");
    }
  });
});

describe("account-scope MCP server names", () => {
  const base = {
    organizationId: "",
    organizationName: "SystemVitals account",
    apiUrl: "https://api.example.com/graphql",
    token: "svt_account_secret",
    scope: "account" as const,
  };

  it("configures Gemini without persisting a bearer token or skipping confirmations", () => {
    const config = generateAgentConnectionConfig({ ...base, client: "gemini" });
    expect(config).not.toContain(base.token);
    expect(JSON.parse(config).mcpServers.systemvitals).toEqual({
      command: "systemvitals-mcp",
      env: { SYSTEMVITALS_API_URL: base.apiUrl, SYSTEMVITALS_API_TOKEN: "$SYSTEMVITALS_API_TOKEN" },
    });
  });

  it("names the Claude Code server after the product", () => {
    expect(generateAgentConnectionConfig({ ...base, client: "claude-code" })).toContain(
      "claude mcp add 'systemvitals' ",
    );
  });

  it("keys Codex and JSON configs by the product name", () => {
    expect(generateAgentConnectionConfig({ ...base, client: "codex" })).toContain(
      '[mcp_servers."systemvitals"]',
    );
    expect(
      JSON.parse(generateAgentConnectionConfig({ ...base, client: "cursor" })).mcpServers,
    ).toHaveProperty("systemvitals");
  });
});
