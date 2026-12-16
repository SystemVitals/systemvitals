#!/usr/bin/env node
import { makeGql } from "../src/gql.js";
import { createMcpBridge } from "../src/http.js";

const {
  SYSTEMVITALS_API_URL: apiUrl,
  SYSTEMVITALS_API_TOKEN: token,
  SYSTEMVITALS_MCP_SECRET: secret,
  SYSTEMVITALS_MCP_ORIGIN: origin,
  SYSTEMVITALS_MCP_MANAGEMENT: management,
  SYSTEMVITALS_MCP_PORT: port = "8787",
} = process.env;
if (!apiUrl || !token?.startsWith("svt_") || !secret || !origin) {
  throw new Error(
    "Set SYSTEMVITALS_API_URL, SYSTEMVITALS_API_TOKEN (account PAT), SYSTEMVITALS_MCP_SECRET and SYSTEMVITALS_MCP_ORIGIN.",
  );
}
if (!Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65535) {
  throw new Error("Invalid SYSTEMVITALS_MCP_PORT.");
}
const server = createMcpBridge(makeGql(apiUrl, token), {
  origin,
  secret,
  management: management === "true",
});
server.listen(Number(port), "127.0.0.1", () => {
  console.error(`SystemVitals MCP listening on http://127.0.0.1:${port}/mcp`);
});
