import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Gql } from "./gql.js";
import {
  createGuardedServer,
  hasJsonContentType,
  isForeignRequest,
  isSecureOrLocalUrl,
  ORIGIN_ERROR,
  readJsonBody,
  reject,
  serveMcp,
} from "./http-shared.js";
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

export function createMcpBridge(gql: Gql, options: BridgeOptions) {
  const origin = new URL(options.origin);
  if (options.origin !== origin.origin || !isSecureOrLocalUrl(origin)) {
    throw new Error(ORIGIN_ERROR);
  }
  if (!/^[a-zA-Z0-9_-]{32,128}$/.test(options.secret) || options.secret.startsWith("svt_")) {
    throw new Error("Use a separate random MCP secret of 32–128 URL-safe characters.");
  }
  const expected = Buffer.from(`Bearer ${options.secret}`);
  const tools = new Set(options.management ? managementTools : readTools);

  async function handle(request: IncomingMessage, response: ServerResponse) {
    response.setHeader("Cache-Control", "no-store");
    if (request.url !== "/mcp") return reject(response, 404);
    if (isForeignRequest(request, origin)) return reject(response, 403);
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      return reject(response, 405);
    }
    const supplied = Buffer.from(request.headers.authorization ?? "");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      response.setHeader("WWW-Authenticate", 'Bearer realm="SystemVitals"');
      return reject(response, 401);
    }
    if (!hasJsonContentType(request)) return reject(response, 415);
    const body = await readJsonBody(request, response);
    if (response.writableEnded) return;
    const { server, toolNames } = await buildServer(gql, tools);
    if (!toolNames.includes("list_down_checks")) {
      await server.close();
      return reject(response, 403);
    }
    await serveMcp(server, request, response, body);
  }

  return createGuardedServer(handle);
}
