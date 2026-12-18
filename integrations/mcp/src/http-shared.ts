import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

// Request checks shared by the private bridge (http.ts) and the hosted OAuth
// service (hosted.ts). Neither logs headers or bodies.

const MAX_BODY_BYTES = 256 * 1024;

export const ORIGIN_ERROR =
  "Set SYSTEMVITALS_MCP_ORIGIN to the HTTPS origin without a path, or a local HTTP origin.";

/** HTTPS, or HTTP on localhost/127.0.0.1 for local development. */
export function isSecureOrLocalUrl(url: URL): boolean {
  return (
    url.protocol === "https:" ||
    (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))
  );
}

export function reject(response: ServerResponse, status: number) {
  if (!response.headersSent) response.writeHead(status);
  response.end();
}

/** DNS-rebinding guard: the public Host, and no foreign browser Origin. */
export function isForeignRequest(request: IncomingMessage, origin: URL): boolean {
  return (
    request.headers.host !== origin.host ||
    (request.headers.origin !== undefined && request.headers.origin !== origin.origin)
  );
}

export function hasJsonContentType(request: IncomingMessage): boolean {
  return request.headers["content-type"]?.split(";")[0].trim() === "application/json";
}

/**
 * Reads a JSON body of at most 256 KiB. Answers 413 or 400 itself and then
 * resolves undefined with `response.writableEnded` set.
 */
export async function readJsonBody(request: IncomingMessage, response: ServerResponse) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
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

/** Serves one request on a stateless Streamable HTTP transport. */
export async function serveMcp(
  server: McpServer,
  request: IncomingMessage,
  response: ServerResponse,
  body: unknown,
) {
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  response.once("close", () => void server.close().catch(() => undefined));
  await server.connect(transport);
  await transport.handleRequest(request, response, body);
}

/** An HTTP server whose unexpected failures become an empty 502. */
export function createGuardedServer(
  handle: (request: IncomingMessage, response: ServerResponse) => Promise<void>,
) {
  return createServer({ requestTimeout: 30_000 }, (request, response) => {
    void handle(request, response).catch(() => reject(response, 502));
  });
}
