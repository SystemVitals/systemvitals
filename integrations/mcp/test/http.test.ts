import { afterEach, describe, expect, it, vi } from "vitest";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createMcpBridge } from "../src/http.js";
import type { Gql } from "../src/gql.js";

const secret = "test-only-bridge-credential-not-a-pat";
const origin = "https://monitor.example.test";
const headers = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
const credential = {
  authKind: "api-token",
  credentialMode: "ACCOUNT",
  capabilities: ["account:manage"],
  organizationId: null,
  projectId: null,
};
const gql = vi.fn<Gql>(async (query) =>
  query.includes("apiCredential")
    ? { apiCredential: credential }
    : query.includes("CheckEvidence")
      ? { checkEvidence: { id: "c-1", status: "DOWN", events: [{ statusCode: 503 }] } }
      : { accountDownChecks: [{ id: "c-1", name: "Checkout" }] },
);

const servers: ReturnType<typeof createMcpBridge>[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
  gql.mockClear();
});

async function listen(management = false) {
  // Use a kernel-selected port and verify public Host through a local test proxy.
  const bridge = createMcpBridge(gql, { origin, secret, management });
  bridge.prependListener("request", (req) => {
    req.headers.host = new URL(origin).host;
  });
  servers.push(bridge);
  bridge.listen(0, "127.0.0.1");
  await once(bridge, "listening");
  return new URL(`http://127.0.0.1:${(bridge.address() as AddressInfo).port}/mcp`);
}

describe("private HTTP bridge", () => {
  it("rejects insecure origins, short keys and upstream tokens as bridge secrets", () => {
    expect(() => createMcpBridge(gql, { secret, origin: "http://public.example" })).toThrow();
    expect(() => createMcpBridge(gql, { secret: "test", origin })).toThrow();
    expect(() => createMcpBridge(gql, { secret: "svt_" + secret, origin })).toThrow();
  });

  it("rejects unauthenticated and cross-origin requests before discovery", async () => {
    const url = await listen();
    expect((await fetch(url, { method: "POST" })).status).toBe(401);
    expect(
      (await fetch(url, { method: "POST", headers: { ...headers, origin: "https://other.example" } }))
        .status,
    ).toBe(403);
    expect((await fetch(url, { headers })).status).toBe(405);
    expect((await fetch(url, { method: "POST", headers, body: "{" })).status).toBe(400);
    expect((await fetch(url, { method: "POST", headers, body: " ".repeat(270000) })).status).toBe(413);
    expect(gql).not.toHaveBeenCalled();
  });

  it.each([false, true])("discovers tools and lists failures with management=%s", async (management) => {
    const url = await listen(management);
    const client = new Client({ name: "bridge-test", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name);
      if (management) {
        expect(names).toContain("resume_check");
        expect(names).not.toContain("delete_check");
        expect(names).not.toContain("get_account");
      } else {
        expect(names).toEqual(["list_down_checks", "get_check_evidence"]);
      }
      expect(tools.find((t) => t.name === "list_down_checks")?.annotations?.readOnlyHint).toBe(true);
      const result = await client.callTool({ name: "list_down_checks", arguments: {} });
      expect(JSON.stringify(result.content)).toContain("Checkout");
      const evidence = await client.callTool({ name: "get_check_evidence", arguments: { id: "c-1" } });
      expect(JSON.stringify(evidence.content)).toContain("503");
      const prompt = await client.getPrompt({ name: "triage_outages" });
      expect(prompt.messages[0].content).toMatchObject({
        text: expect.stringContaining("Do not make changes"),
      });
      expect(gql.mock.calls.flat().join(" ")).not.toContain(secret);
      gql.mockRejectedValueOnce(new Error("upstream private failure"));
      await expect(client.listTools()).rejects.toMatchObject({ code: 502 });
    } finally {
      await client.close();
    }
  });
});
