import { createHash } from "node:crypto";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { OAUTH_TOOL_NAMES } from "./account-tools.js";
import { fetchCredential, type Credential } from "./credential.js";
import {
  CredentialForbiddenError,
  CredentialRejectedError,
  makeGql as makeApiGql,
  type Gql,
} from "./gql.js";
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
import { FixedWindowLimiter } from "./rate-limit.js";
import { buildServer } from "./server.js";

export interface HostedOptions {
  /** The API's GraphQL URL; each request forwards the caller's own token. */
  apiUrl: string;
  /** Public origin of this service, e.g. https://mcp.systemvitals.link. */
  origin: string;
  /** The API's OAuth issuer, exactly as the API advertises it. */
  issuer: string;
  /** Key the per-IP limit on the rightmost X-Forwarded-For entry. */
  trustProxy?: boolean;
  /** Authentication failures allowed per client IP per minute (default 600). */
  ipLimit?: number;
  makeGql?: (token: string) => Gql;
  now?: () => number;
}

const SCOPE = "health:read";
const METADATA_PATH = "/.well-known/oauth-protected-resource";
const WINDOW_MS = 60_000;
const REQUESTS_PER_TOKEN = 120;
const FAILURES_PER_IP = 600;
const ACCESS_TOKEN = /^svo_[A-Za-z0-9_-]{16,256}$/;
const ISSUER_ERROR =
  "Set SYSTEMVITALS_OAUTH_ISSUER to the API's OAuth issuer: an HTTPS URL, or a local HTTP URL, without a query or fragment.";
const API_URL_ERROR = "Set SYSTEMVITALS_API_URL to the API's HTTP(S) GraphQL URL.";

/** Same normalization as the API's OAUTH_ISSUER, so both strings match exactly. */
function withoutTrailingSlash(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

function parseUrl(value: string, message: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new Error(message);
  }
}

function readConfig(options: HostedOptions) {
  const origin = withoutTrailingSlash(options.origin);
  const originUrl = parseUrl(origin, ORIGIN_ERROR);
  if (origin !== originUrl.origin || !isSecureOrLocalUrl(originUrl)) {
    throw new Error(ORIGIN_ERROR);
  }

  // RFC 8414 §3.3: clients compare the issuer exactly, so require its canonical form.
  const issuer = withoutTrailingSlash(options.issuer);
  const issuerUrl = parseUrl(issuer, ISSUER_ERROR);
  if (
    !isSecureOrLocalUrl(issuerUrl) ||
    issuerUrl.username ||
    issuerUrl.password ||
    issuerUrl.search ||
    issuerUrl.hash ||
    /[?#]/.test(issuer) ||
    issuerUrl.href.replace(/\/$/, "") !== issuer
  ) {
    throw new Error(ISSUER_ERROR);
  }

  const apiUrl = options.apiUrl.trim();
  const api = parseUrl(apiUrl, API_URL_ERROR);
  if (!["http:", "https:"].includes(api.protocol) || api.username || api.password) {
    throw new Error(API_URL_ERROR);
  }
  return { origin, originUrl, issuer, apiUrl };
}

/**
 * The hosted, multi-user MCP endpoint for Claude and ChatGPT connectors.
 *
 * It accepts only OAuth access tokens (`svo_`) issued by the API, forwards
 * each caller's own token to the API and exposes only the OAuth tool set.
 * Unauthenticated requests get an RFC 9728 challenge so clients start OAuth.
 * Rate limits are enforced here, in memory per instance. Authenticated traffic
 * is limited to 120 requests per minute per token (keyed by its SHA-256).
 * Claude's and ChatGPT's backends call from a few egress IPs shared by all
 * their users, so the per-IP limit counts only authentication failures (600
 * per minute) to stop floods of guessed tokens; an IP over it is refused
 * before discovery. Nothing is logged.
 */
export function createHostedMcpServer(options: HostedOptions): Server {
  const { origin, originUrl, issuer, apiUrl } = readConfig(options);
  const challenge = `Bearer resource_metadata="${origin}${METADATA_PATH}/mcp", scope="${SCOPE}"`;
  const metadata = JSON.stringify({
    resource: `${origin}/mcp`,
    authorization_servers: [issuer],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "SystemVitals",
  });
  const now = options.now ?? Date.now;
  const tokenLimiter = new FixedWindowLimiter(REQUESTS_PER_TOKEN, WINDOW_MS, now);
  const ipLimiter = new FixedWindowLimiter(options.ipLimit ?? FAILURES_PER_IP, WINDOW_MS, now);
  const gqlFor = options.makeGql ?? ((token: string) => makeApiGql(apiUrl, token));
  const allowedTools: ReadonlySet<string> = new Set(OAUTH_TOOL_NAMES);

  function clientIp(request: IncomingMessage): string {
    if (options.trustProxy) {
      const header = request.headers["x-forwarded-for"];
      const forwarded = Array.isArray(header) ? header.join(",") : header;
      const nearest = forwarded?.split(",").at(-1)?.trim();
      if (nearest) return nearest;
    }
    return request.socket.remoteAddress ?? "unknown";
  }

  function bearerToken(request: IncomingMessage): string | undefined {
    const match = /^(\S+) +(\S+)$/.exec(request.headers.authorization ?? "");
    if (match?.[1].toLowerCase() !== "bearer" || !ACCESS_TOKEN.test(match[2])) return;
    return match[2];
  }

  function unauthorized(response: ServerResponse) {
    response.setHeader("WWW-Authenticate", challenge);
    reject(response, 401);
  }

  function tooManyRequests(response: ServerResponse) {
    response.setHeader("Retry-After", String(WINDOW_MS / 1000));
    reject(response, 429);
  }

  function sendJson(
    request: IncomingMessage,
    response: ServerResponse,
    body: string,
    headers: Record<string, string> = {},
  ) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.setHeader("Allow", "GET, HEAD");
      return reject(response, 405);
    }
    response.writeHead(200, { "Content-Type": "application/json", ...headers });
    response.end(body);
  }

  async function handleMcp(request: IncomingMessage, response: ServerResponse) {
    if (isForeignRequest(request, originUrl)) return reject(response, 403);
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      return reject(response, 405);
    }
    const ip = clientIp(request);
    if (ipLimiter.blocked(ip)) return tooManyRequests(response);
    const authenticationFailed = () => {
      ipLimiter.take(ip);
      unauthorized(response);
    };
    const token = bearerToken(request);
    if (!token) return authenticationFailed();
    const tokenKey = createHash("sha256").update(token).digest("base64url");
    if (!tokenLimiter.take(tokenKey)) return tooManyRequests(response);
    if (!hasJsonContentType(request)) return reject(response, 415);
    const body = await readJsonBody(request, response);
    if (response.writableEnded) return;

    const gql = gqlFor(token);
    let credential: Credential | undefined;
    try {
      credential = await fetchCredential(gql);
    } catch (error) {
      // Clients refresh or restart OAuth on 401; anything else is an empty 502.
      if (error instanceof CredentialRejectedError) return authenticationFailed();
      if (error instanceof CredentialForbiddenError) return reject(response, 403);
      throw error;
    }
    if (credential?.credentialMode !== "OAUTH") return authenticationFailed();
    const { server } = await buildServer(gql, allowedTools, credential);
    await serveMcp(server, request, response, body);
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    response.setHeader("Cache-Control", "no-store");
    const path = request.url?.split("?")[0];
    if (path === "/mcp") return handleMcp(request, response);
    if (path === METADATA_PATH || path === `${METADATA_PATH}/mcp`) {
      return sendJson(request, response, metadata, { "Access-Control-Allow-Origin": "*" });
    }
    if (path === "/health") return sendJson(request, response, '{"status":"ok"}');
    return reject(response, 404);
  }

  const server = createGuardedServer(handle);
  // Outlive the reverse proxy's idle upstream connections (Traefik: 90 s) so
  // it never reuses a socket that Node is closing, which would surface as 502.
  server.keepAliveTimeout = 95_000;
  return server;
}
