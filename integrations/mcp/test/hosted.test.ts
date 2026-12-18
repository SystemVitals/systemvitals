import { afterEach, describe, expect, it, vi } from "vitest";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  discoverOAuthProtectedResourceMetadata,
  extractWWWAuthenticateParams,
} from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { OAUTH_TOOL_NAMES } from "../src/account-tools.js";
import {
  CredentialForbiddenError,
  CredentialRejectedError,
  type Gql,
} from "../src/gql.js";
import { createHostedMcpServer, type HostedOptions } from "../src/hosted.js";
import { FixedWindowLimiter } from "../src/rate-limit.js";

const origin = "https://mcp.example.test";
const issuer = "https://api.example.test";
const apiUrl = "https://api.example.test/graphql";
const token = `svo_${"a".repeat(43)}`;
const otherToken = `svo_${"b".repeat(43)}`;
const metadataUrl = `${origin}/.well-known/oauth-protected-resource/mcp`;
const challenge = `Bearer resource_metadata="${metadataUrl}", scope="health:read"`;
const metadata = {
  resource: `${origin}/mcp`,
  authorization_servers: [issuer],
  scopes_supported: ["health:read"],
  bearer_methods_supported: ["header"],
  resource_name: "SystemVitals",
};
const oauthCredential = {
  authKind: "oauth",
  credentialMode: "OAUTH",
  capabilities: ["health:read"],
  organizationId: null,
  organizationName: null,
  projectId: null,
  projectName: null,
};
const accountCredential = {
  ...oauthCredential,
  authKind: "api-token",
  credentialMode: "ACCOUNT",
  capabilities: ["account:manage"],
};
const initialize = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "hosted-test", version: "1" },
  },
});
const mcpHeaders = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
};
const withToken = (value: string) => ({ ...mcpHeaders, authorization: `Bearer ${value}` });

const gql = vi.fn<Gql>(async (query) =>
  query.includes("apiCredential")
    ? { apiCredential: oauthCredential }
    : { accountDownChecks: [{ id: "c-1", name: "Checkout" }] },
);
const makeGql = vi.fn((_token: string) => gql);

let clock = Date.UTC(2026, 11, 18, 12);
const servers: ReturnType<typeof createHostedMcpServer>[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
  gql.mockClear();
  makeGql.mockClear();
  vi.unstubAllGlobals();
  clock = Date.UTC(2026, 11, 18, 12);
});

async function listen(overrides: Partial<HostedOptions> = {}) {
  const server = createHostedMcpServer({
    apiUrl,
    origin,
    issuer,
    makeGql,
    now: () => clock,
    ...overrides,
  });
  // Tests reach a kernel-selected port; present the public Host as the proxy does.
  server.prependListener("request", (req) => {
    if (req.headers.host?.startsWith("127.0.0.1:")) req.headers.host = new URL(origin).host;
  });
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
}

function post(base: URL, headers: Record<string, string>, body?: string) {
  return fetch(new URL("/mcp", base), { method: "POST", headers, body });
}

function rawRequest(base: URL, path: string, method: string, headers: Record<string, string>) {
  return new Promise<number>((resolve, reject) => {
    const req = httpRequest(new URL(path, base), { method, headers }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
}

async function authFailure(base: URL) {
  return (await post(base, mcpHeaders, initialize)).status;
}

describe("hosted OAuth MCP service", () => {
  it("serves protected resource metadata at both well-known paths", async () => {
    const base = await listen();
    for (const path of [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
    ]) {
      const response = await fetch(new URL(path, base));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toMatch(/^application\/json/);
      expect(await response.json()).toEqual(metadata);
    }
    await expect(discoverOAuthProtectedResourceMetadata(new URL("/mcp", base))).resolves.toEqual(
      metadata,
    );
    const wrongMethod = await fetch(new URL("/.well-known/oauth-protected-resource", base), {
      method: "POST",
    });
    expect(wrongMethod.status).toBe(405);
    expect((await fetch(new URL("/.well-known/other", base))).status).toBe(404);
  });

  it("normalizes trailing slashes and rejects unsafe configuration", async () => {
    const base = await listen({ origin: `${origin}/`, issuer: `${issuer}//` });
    const normalized = await fetch(new URL("/.well-known/oauth-protected-resource", base));
    expect(await normalized.json()).toEqual(metadata);
    const valid = { apiUrl, origin, issuer, makeGql };
    for (const options of [
      { ...valid, origin: "http://mcp.example.test" },
      { ...valid, origin: `${origin}/mcp` },
      { ...valid, origin: "not a url" },
      { ...valid, issuer: "http://api.example.test" },
      { ...valid, issuer: `${issuer}?tenant=1` },
      { ...valid, issuer: `${issuer}/?tenant=1` },
      { ...valid, issuer: `${issuer}/#frag` },
      { ...valid, issuer: `${issuer}/oauth#frag` },
      { ...valid, issuer: `${issuer}/?` },
      { ...valid, issuer: "" },
      { ...valid, apiUrl: "ftp://api.example.test/graphql" },
    ]) {
      expect(() => createHostedMcpServer(options)).toThrow(/^Set SYSTEMVITALS_/);
    }
    const local = { ...valid, origin: "http://localhost:8787", issuer: "http://127.0.0.1:8888" };
    expect(() => createHostedMcpServer(local)).not.toThrow();
  });

  it("answers GET /health for the platform health check", async () => {
    const base = await listen();
    const response = await fetch(new URL("/health", base));
    expect(response.status).toBe(200);
    expect(await rawRequest(base, "/health", "GET", { host: "localhost:8787" })).toBe(200);
  });

  it("challenges missing and non-OAuth tokens before any upstream call", async () => {
    const base = await listen();
    for (const authorization of [
      undefined,
      "Bearer svt_0123456789abcdef0123456789abcdef01234567",
      "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1LTEifQ.c2lnbmF0dXJl",
      `Basic ${Buffer.from(`user:${token}`).toString("base64")}`,
      "Bearer svo_",
      `Bearer ${token} extra`,
    ]) {
      const headers: Record<string, string> = authorization
        ? { ...mcpHeaders, authorization }
        : { ...mcpHeaders };
      const response = await post(base, headers, initialize);
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe(challenge);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(extractWWWAuthenticateParams(response)).toEqual({
        resourceMetadataUrl: new URL(metadataUrl),
        scope: "health:read",
      });
    }
    expect(makeGql).not.toHaveBeenCalled();
    expect(gql).not.toHaveBeenCalled();
  });

  it("expired access token yields 401", async () => {
    const base = await listen();
    gql.mockRejectedValueOnce(
      new CredentialRejectedError("SystemVitals credential has expired."),
    );
    const response = await post(base, withToken(token), initialize);
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(challenge);
    expect(await response.text()).toBe("");
    expect(makeGql).toHaveBeenCalledWith(token);
  });

  it("challenges a token whose discovery reports a non-OAuth credential", async () => {
    const base = await listen();
    gql.mockResolvedValueOnce({ apiCredential: accountCredential });
    const response = await post(base, withToken(token), initialize);
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(challenge);
  });

  it("answers 403 for a forbidden discovery and 502 without internals otherwise", async () => {
    const base = await listen();
    gql.mockRejectedValueOnce(new CredentialForbiddenError("Forbidden"));
    const forbidden = await post(base, withToken(token), initialize);
    expect(forbidden.status).toBe(403);
    expect(forbidden.headers.get("www-authenticate")).toBeNull();

    gql.mockRejectedValueOnce(new Error(`upstream private failure ${token}`));
    const failed = await post(base, withToken(token), initialize);
    expect(failed.status).toBe(502);
    expect(await failed.text()).toBe("");
  });

  it("maps the API's GraphQL credential errors through makeGql", async () => {
    const upstream: { authorization: string | null; body: string }[] = [];
    const realFetch = globalThis.fetch;
    const answers = [
      { message: "Credential revoked", extensions: { code: "UNAUTHENTICATED" } },
      { message: "Forbidden resource", extensions: { code: "FORBIDDEN" } },
    ];
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input) !== apiUrl) return realFetch(input, init);
      upstream.push({
        authorization: new Headers(init?.headers).get("authorization"),
        body: String(init?.body),
      });
      return Response.json({ data: null, errors: [answers.shift()] });
    });
    const base = await listen({ makeGql: undefined });

    const revoked = await post(base, withToken(token), initialize);
    expect(revoked.status).toBe(401);
    expect(revoked.headers.get("www-authenticate")).toBe(challenge);
    expect((await post(base, withToken(token), initialize)).status).toBe(403);
    expect(upstream).toHaveLength(2);
    expect(upstream[0].authorization).toBe(`Bearer ${token}`);
    expect(upstream[0].body).toContain("apiCredential");
  });

  it("rejects foreign hosts, origins, methods and bodies before discovery", async () => {
    const base = await listen();
    const foreignHost = { ...withToken(token), host: "evil.example" };
    expect(await rawRequest(base, "/mcp", "POST", foreignHost)).toBe(403);
    const foreignOrigin = { ...withToken(token), origin: "https://claude.ai.evil.example" };
    expect((await post(base, foreignOrigin, initialize)).status).toBe(403);
    const get = await fetch(new URL("/mcp", base), { headers: withToken(token) });
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
    expect(
      (await post(base, { ...withToken(token), "content-type": "text/plain" }, initialize)).status,
    ).toBe(415);
    expect((await post(base, withToken(token), "{")).status).toBe(400);
    expect((await post(base, withToken(token), " ".repeat(270_000))).status).toBe(413);
    expect((await fetch(new URL("/other", base))).status).toBe(404);
    expect(makeGql).not.toHaveBeenCalled();
  });

  it("lists exactly the OAuth tools and calls list_down_checks for a valid token", async () => {
    const base = await listen();
    const client = new Client({ name: "hosted-test", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL("/mcp", base), {
        requestInit: { headers: { authorization: `Bearer ${token}`, origin } },
      }),
    );
    try {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual([...OAUTH_TOOL_NAMES]);
      expect(tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
      expect(tools.find((tool) => tool.name === "get_health_overview")?.title).toBe(
        "Get health overview",
      );
      const result = await client.callTool({ name: "list_down_checks", arguments: {} });
      expect(result.isError).toBeFalsy();
      expect(JSON.stringify(result.content)).toContain("Checkout");
    } finally {
      await client.close();
    }
    expect(makeGql).toHaveBeenCalled();
    expect(makeGql.mock.calls.every(([value]) => value === token)).toBe(true);
    // One discovery per HTTP request: buildServer reuses the verified credential.
    const discoveries = gql.mock.calls.filter(([query]) => query.includes("apiCredential"));
    expect(discoveries).toHaveLength(makeGql.mock.calls.length);
    expect(JSON.stringify(gql.mock.calls)).not.toContain(token);
  });

  it("rate limits per token", async () => {
    const base = await listen();
    // No content type: each request passes the limiter, then stops at 415 with no upstream call.
    const bare = (value: string) => post(base, { authorization: `Bearer ${value}` });
    for (let i = 0; i < 120; i += 1) expect((await bare(token)).status).toBe(415);
    const limited = await bare(token);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    expect((await bare(otherToken)).status).toBe(415);
    clock += 60_000;
    expect((await bare(token)).status).toBe(415);
    expect(makeGql).not.toHaveBeenCalled();
  });

  it("limits failures per client IP, keyed on the rightmost entry behind a trusted proxy", async () => {
    const base = await listen({ trustProxy: true });
    const from = (forwardedFor: string) =>
      post(base, { ...mcpHeaders, "x-forwarded-for": forwardedFor }, initialize);
    for (let i = 0; i < 600; i += 1) {
      expect((await from(`198.51.100.${i % 250}, 203.0.113.7`)).status).toBe(401);
    }
    expect((await from("198.51.100.1, 203.0.113.7")).status).toBe(429);
    expect((await from("203.0.113.7, 203.0.113.8")).status).toBe(401);
    expect((await from("203.0.113.8,203.0.113.7")).status).toBe(429);
  });

  it("leaves authenticated traffic to the per-token limit, not the per-IP limit", async () => {
    // Claude's and ChatGPT's backends reach this service for all their users from shared IPs.
    const base = await listen({ ipLimit: 3 });
    for (const value of [token, otherToken]) {
      for (let i = 0; i < 5; i += 1) {
        const response = await post(base, withToken(value), initialize);
        expect(response.status).toBe(200);
        await response.text();
      }
    }
    expect(await authFailure(base)).toBe(401);
    expect((await post(base, withToken(token), initialize)).status).toBe(200);
  });

  it("charges authentication failures to the per-IP limit and blocks before discovery", async () => {
    const base = await listen({ ipLimit: 4 });
    expect((await post(base, mcpHeaders, initialize)).status).toBe(401);
    expect(
      (await post(base, withToken("svt_0123456789abcdef0123456789abcdef01234567"), initialize))
        .status,
    ).toBe(401);
    gql.mockRejectedValueOnce(new CredentialRejectedError("SystemVitals credential has expired."));
    expect((await post(base, withToken(token), initialize)).status).toBe(401);
    gql.mockResolvedValueOnce({ apiCredential: accountCredential });
    expect((await post(base, withToken(token), initialize)).status).toBe(401);
    makeGql.mockClear();
    gql.mockClear();

    const blocked = await post(base, withToken(otherToken), initialize);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("60");
    expect(await authFailure(base)).toBe(429);
    expect(makeGql).not.toHaveBeenCalled();
    expect(gql).not.toHaveBeenCalled();

    clock += 60_000;
    expect((await post(base, withToken(otherToken), initialize)).status).toBe(200);
  });

  it("ignores x-forwarded-for unless trustProxy is set", async () => {
    const base = await listen();
    for (let i = 0; i < 600; i += 1) {
      const response = await post(
        base,
        { ...mcpHeaders, "x-forwarded-for": `203.0.113.${i % 250}` },
        initialize,
      );
      expect(response.status).toBe(401);
    }
    expect(
      (await post(base, { ...mcpHeaders, "x-forwarded-for": "192.0.2.1" }, initialize)).status,
    ).toBe(429);
  });
});

describe("FixedWindowLimiter", () => {
  it("allows the limit per window and prunes expired windows", () => {
    let now = 0;
    const limiter = new FixedWindowLimiter(2, 1000, () => now);
    expect([limiter.take("a"), limiter.take("a"), limiter.take("a")]).toEqual([true, true, false]);
    expect(limiter.take("b")).toBe(true);
    now = 999;
    expect(limiter.take("a")).toBe(false);
    now = 1000;
    expect(limiter.take("a")).toBe(true);
    for (let i = 0; i < 100; i += 1) limiter.take(`key-${i}`);
    expect(limiter.size).toBe(101);
    now = 5000;
    limiter.take("c");
    expect(limiter.size).toBe(1);
  });

  it("reports a blocked key without counting a request", () => {
    let now = 0;
    const limiter = new FixedWindowLimiter(2, 1000, () => now);
    expect(limiter.blocked("a")).toBe(false);
    expect(limiter.size).toBe(0);
    limiter.take("a");
    expect(limiter.blocked("a")).toBe(false);
    expect(limiter.blocked("a")).toBe(false);
    limiter.take("a");
    expect(limiter.blocked("a")).toBe(true);
    expect(limiter.blocked("b")).toBe(false);
    now = 1000;
    expect(limiter.blocked("a")).toBe(false);
  });
});
