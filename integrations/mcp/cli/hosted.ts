#!/usr/bin/env node
import { createHostedMcpServer } from "../src/hosted.js";

const {
  SYSTEMVITALS_API_URL: apiUrl,
  SYSTEMVITALS_MCP_ORIGIN: origin,
  SYSTEMVITALS_OAUTH_ISSUER: issuer,
  SYSTEMVITALS_MCP_PORT: port = "8787",
  SYSTEMVITALS_MCP_TRUST_PROXY: trustProxy = "false",
} = process.env;
if (!apiUrl?.trim() || !origin?.trim() || !issuer?.trim()) {
  throw new Error(
    "Set SYSTEMVITALS_API_URL, SYSTEMVITALS_MCP_ORIGIN and SYSTEMVITALS_OAUTH_ISSUER.",
  );
}
if (!Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65535) {
  throw new Error("Invalid SYSTEMVITALS_MCP_PORT.");
}
if (trustProxy !== "true" && trustProxy !== "false") {
  throw new Error("Set SYSTEMVITALS_MCP_TRUST_PROXY to true or false.");
}

const server = createHostedMcpServer({
  apiUrl,
  origin,
  issuer,
  trustProxy: trustProxy === "true",
});
// TLS ends at the reverse proxy, so listen on every container interface.
server.listen(Number(port), "0.0.0.0", () => {
  console.error(`SystemVitals hosted MCP listening on http://0.0.0.0:${port}/mcp`);
});

// Finish in-flight requests on a rolling deploy instead of waiting for SIGKILL.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
