import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Gql } from "./gql.js";
import { buildServer } from "./server.js";

interface BridgeOptions {
  origin: string;
  secret: string;
  management?: boolean;
}

// A private, single-account bridge. Never give a remote client the upstream
// PAT or accept an upstream URL/credential from an HTTP request.
const readTools = ["list_down_checks", "get_check_evidence"];
const managementTools = [
  ...readTools,
  "list_checks",
  "get_check",
  "create_heartbeat_check",
  "create_active_check",
  "update_check",
  "pause_check",
  "resume_check",
  "list_channels",
  "set_check_channel_enabled",
];

function reject(response: ServerResponse, status: number) {
  if (!response.headersSent) response.writeHead(status);
  response.end();
}

async function readBody(request: IncomingMessage, response: ServerResponse) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 256 * 1024) {
      reject(response, 413);
      return;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    reject(response, 400);
  }
}

export function createMcpBridge(gql: Gql, options: BridgeOptions) {
  const origin = new URL(options.origin);
  if (
    options.origin !== origin.origin ||
    (origin.protocol !== "https:" &&
      !(origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname)))
  ) {
    throw new Error(
      "Set SYSTEMVITALS_MCP_ORIGIN to the HTTPS origin without a path, or a local HTTP origin.",
    );
  }
  if (!/^[a-zA-Z0-9_-]{32,128}$/.test(options.secret) || options.secret.startsWith("svt_")) {
    throw new Error("Use a separate random MCP secret of 32–128 URL-safe characters.");
  }
  const expected = Buffer.from(`Bearer ${options.secret}`);
  const tools = new Set(options.management ? managementTools : readTools);

  async function handle(request: IncomingMessage, response: ServerResponse) {
    response.setHeader("Cache-Control", "no-store");
    if (request.url !== "/mcp") return reject(response, 404);
    if (
      request.headers.host !== origin.host ||
      (request.headers.origin !== undefined && request.headers.origin !== origin.origin)
    ) {
      return reject(response, 403);
    }
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      return reject(response, 405);
    }
    const supplied = Buffer.from(request.headers.authorization ?? "");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      response.setHeader("WWW-Authenticate", 'Bearer realm="SystemVitals"');
      return reject(response, 401);
    }
    if (request.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
      return reject(response, 415);
    }
    const body = await readBody(request, response);
    if (response.writableEnded) return;
    const { server, toolNames } = await buildServer(gql, tools);
    if (!toolNames.includes("list_down_checks")) {
      await server.close();
      return reject(response, 403);
    }
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    response.once("close", () => void server.close().catch(() => undefined));
    await server.connect(transport);
    await transport.handleRequest(request, response, body);
  }

  return createServer({ requestTimeout: 30_000 }, (request, response) => {
    void handle(request, response).catch(() => reject(response, 502));
  });
}
