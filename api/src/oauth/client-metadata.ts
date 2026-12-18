import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { Agent, request } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { readOAuthSettings } from './oauth-config';
import { OAuthClientError } from './oauth-errors';

/**
 * Client ID Metadata Documents (CIMD): the client_id is an HTTPS URL whose
 * JSON document names the client and its redirect URIs. Fetching it is the
 * SSRF surface of the OAuth server, so every step here fails closed.
 */

export const CLIENT_METADATA_MAX_BYTES = 5120;
export const CLIENT_METADATA_TIMEOUT_MS = 5000;
export const CLIENT_METADATA_MAX_CACHE_SECONDS = 86_400;

/** Injection tokens for the network seams (tests and e2e stub them). */
export const CLIENT_METADATA_LOOKUP = Symbol('CLIENT_METADATA_LOOKUP');
export const CLIENT_METADATA_FETCH = Symbol('CLIENT_METADATA_FETCH');

const MAX_CACHE_ENTRIES = 500;
const MAX_URL_LENGTH = 2048;
const MAX_CLIENT_NAME_LENGTH = 100;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const UNSAFE_NAME_CHARS = /[\p{Cc}\p{Cf}]/gu;
const ADDRESS_REFUSED = 'ERR_OAUTH_CLIENT_ADDRESS';
const USER_AGENT = 'SystemVitals-OAuth/1';

export interface OAuthClient {
  clientId: string;
  clientName: string;
  /** Host of the client_id URL; shown next to the self-declared name. */
  clientHost: string;
  redirectUris: readonly string[];
}

export interface FetchedDocument {
  status: number;
  /** Empty unless status is 200. */
  body: string;
  cacheControl?: string;
}

export interface FetchDocumentOptions {
  /** Resolver for the socket; refuses non-public addresses. */
  lookup: LookupFunction;
  timeoutMs: number;
  maxBytes: number;
}

export type FetchDocument = (
  url: URL,
  options: FetchDocumentOptions,
) => Promise<FetchedDocument>;

// ---------------------------------------------------------------------------
// Address policy
// ---------------------------------------------------------------------------

// IPv4 and IPv6 rules live in separate lists: a BlockList matches IPv4
// addresses against IPv4-mapped IPv6 rules too, so ::ffff:0:0/96 in a shared
// list would block every IPv4 address.
const BLOCKED_IPV4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // RFC 1918
  ['100.64.0.0', 10], // CGNAT (RFC 6598)
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12], // RFC 1918
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.88.99.0', 24], // 6to4 relay anycast
  ['192.168.0.0', 16], // RFC 1918
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, limited broadcast
] as const) {
  BLOCKED_IPV4.addSubnet(network, prefix, 'ipv4');
}

const BLOCKED_IPV6 = new BlockList();
for (const [network, prefix] of [
  ['::', 96], // unspecified, loopback, IPv4-compatible
  ['::ffff:0:0', 96], // IPv4-mapped
  ['::ffff:0:0:0', 96], // IPv4-translated
  ['64:ff9b::', 96], // NAT64
  ['64:ff9b:1::', 48], // local-use NAT64
  ['100::', 64], // discard-only
  ['2001::', 23], // IETF protocol assignments (Teredo, ORCHID, …)
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4
  ['3fff::', 20], // documentation
  ['fc00::', 7], // unique local (ULA)
  ['fe80::', 10], // link-local
  ['fec0::', 10], // site-local (deprecated)
  ['ff00::', 8], // multicast
] as const) {
  BLOCKED_IPV6.addSubnet(network, prefix, 'ipv6');
}

// IPv6 must also be global unicast; anything outside 2000::/3 is refused.
const GLOBAL_UNICAST_IPV6 = new BlockList();
GLOBAL_UNICAST_IPV6.addSubnet('2000::', 3, 'ipv6');

/** True only for a literal, publicly routable unicast address. */
export function isPublicAddress(address: string): boolean {
  // Zone ids (fe80::1%eth0) slip past BlockList, and only link-local
  // addresses carry them.
  if (typeof address !== 'string' || address.includes('%')) return false;
  switch (isIP(address)) {
    case 4:
      return !BLOCKED_IPV4.check(address, 'ipv4');
    case 6:
      return (
        GLOBAL_UNICAST_IPV6.check(address, 'ipv6') &&
        !BLOCKED_IPV6.check(address, 'ipv6')
      );
    default:
      return false;
  }
}

function addressRefused(hostname: string): NodeJS.ErrnoException {
  return Object.assign(
    new Error(`Refusing ${hostname}: it resolves to a non-public address`),
    { code: ADDRESS_REFUSED },
  );
}

/**
 * Wraps a DNS lookup so a socket can only connect to public addresses.
 * Because the check runs inside the socket's own lookup, the address that
 * is checked is the address that is dialled: DNS rebinding between a
 * pre-check and the connect cannot happen. Any non-public answer refuses
 * the whole host.
 */
export function createSafeLookup(
  base: LookupFunction = dnsLookup,
): LookupFunction {
  return (hostname, options, callback) => {
    base(hostname, { ...options, all: true }, (err, answer) => {
      if (err) {
        callback(err, options.all ? [] : '');
        return;
      }
      const addresses: LookupAddress[] = Array.isArray(answer)
        ? answer
        : [{ address: answer, family: isIP(answer) }];
      if (
        addresses.length === 0 ||
        !addresses.every(({ address }) => isPublicAddress(address))
      ) {
        callback(addressRefused(hostname), options.all ? [] : '');
        return;
      }
      if (options.all) callback(null, addresses);
      else callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

// Not the global agent: no keep-alive socket reuse, and NODE_USE_ENV_PROXY
// never routes it through a proxy (where the lookup would only vet the proxy).
const FETCH_AGENT = new Agent({ keepAlive: false });

/**
 * GETs a metadata document over HTTPS through the guarded lookup. Never
 * follows redirects (non-200 answers come back without a body), stops
 * reading past `maxBytes`, and gives up after `timeoutMs` in total.
 */
export const fetchClientDocument: FetchDocument = (
  url,
  { lookup, timeoutMs, maxBytes },
) =>
  new Promise<FetchedDocument>((resolve, reject) => {
    let settled = false;

    const req = request(
      url,
      {
        method: 'GET',
        agent: FETCH_AGENT,
        lookup,
        // A fixed, identifiable agent: bot protection may challenge none at all.
        headers: { accept: 'application/json', 'user-agent': USER_AGENT },
      },
      (res) => {
        // Defence in depth: the lookup already refused non-public hosts.
        const peer = res.socket?.remoteAddress;
        if (!peer || !isPublicAddress(peer)) {
          fail(
            new Error(
              'Client metadata host answered from a non-public address',
            ),
          );
          return;
        }
        const status = res.statusCode ?? 0;
        const cacheControl = res.headers['cache-control'];
        if (status !== 200) {
          succeed({ status, body: '', cacheControl }, true);
          return;
        }
        const declared = Number(res.headers['content-length']);
        if (Number.isFinite(declared) && declared > maxBytes) {
          fail(tooLarge());
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            fail(tooLarge());
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () =>
          succeed({
            status,
            body: Buffer.concat(chunks).toString('utf8'),
            cacheControl,
          }),
        );
        res.on('error', fail);
        res.on('close', () =>
          fail(new Error('Client metadata response ended early')),
        );
      },
    );

    const timer = setTimeout(
      () =>
        fail(
          new Error(`Client metadata request timed out after ${timeoutMs} ms`),
        ),
      timeoutMs,
    );

    function tooLarge(): Error {
      return new Error(
        `Client metadata document is too large (> ${maxBytes} bytes)`,
      );
    }

    function succeed(document: FetchedDocument, abort = false): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (abort) req.destroy();
      resolve(document);
    }

    function fail(error: Error): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req.destroy();
      reject(error);
    }

    req.on('error', fail);
    req.end();
  });

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function parseClientIdUrl(clientId: unknown): URL {
  const invalid = () => new OAuthClientError('invalid_client_id');
  if (
    typeof clientId !== 'string' ||
    clientId.length === 0 ||
    clientId.length > MAX_URL_LENGTH ||
    clientId.includes('#')
  ) {
    throw invalid();
  }
  let url: URL;
  try {
    url = new URL(clientId);
  } catch {
    throw invalid();
  }
  if (
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    // URL drops :443, so any port left is a different one.
    url.port !== '' ||
    url.pathname === '/' ||
    // Canonical form only: no explicit :443, dot segments, uppercase host or
    // stray whitespace. The document must repeat this exact string.
    url.href !== clientId ||
    // Node skips the custom lookup for IP literals, so they never pass.
    isIP(url.hostname.replace(/^\[|\]$/g, '')) !== 0
  ) {
    throw invalid();
  }
  return url;
}

/** https:, or http: on a loopback host; no fragment or credentials. */
function parseRedirectUri(uri: string): URL | null {
  if (uri.length === 0 || uri.length > MAX_URL_LENGTH || uri.includes('#')) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return null;
  }
  if (url.username !== '' || url.password !== '') return null;
  if (url.protocol === 'https:') return url;
  if (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)) return url;
  return null;
}

function displayName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(UNSAFE_NAME_CHARS, '').trim();
  return Array.from(cleaned).slice(0, MAX_CLIENT_NAME_LENGTH).join('').trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseClientDocument(
  clientId: string,
  clientHost: string,
  body: string,
): OAuthClient {
  const invalid = (cause?: unknown) =>
    new OAuthClientError('invalid_metadata', { cause });
  if (Buffer.byteLength(body, 'utf8') > CLIENT_METADATA_MAX_BYTES) {
    throw invalid(new Error('Client metadata document is too large'));
  }
  let document: unknown;
  try {
    document = JSON.parse(body);
  } catch (cause) {
    throw invalid(cause);
  }
  if (!isRecord(document)) throw invalid();
  if (document.client_id !== clientId) {
    throw invalid(new Error('client_id does not match the document URL'));
  }
  const listed: unknown[] = Array.isArray(document.redirect_uris)
    ? document.redirect_uris
    : [];
  const redirectUris = [
    ...new Set(
      listed.filter(
        (uri): uri is string =>
          typeof uri === 'string' && parseRedirectUri(uri) !== null,
      ),
    ),
  ];
  if (redirectUris.length === 0) {
    throw invalid(new Error('No usable redirect_uris'));
  }
  return {
    clientId,
    clientName: displayName(document.client_name) || clientHost,
    clientHost,
    redirectUris: Object.freeze(redirectUris),
  };
}

/** Seconds a document may be reused: Cache-Control max-age, capped at 24 h. */
function cacheTtlSeconds(cacheControl: string | undefined): number {
  if (!cacheControl) return 0;
  const directives = cacheControl
    .split(',')
    .map((directive) => directive.trim().toLowerCase());
  if (
    directives.some(
      (d) => d === 'no-store' || d === 'no-cache' || d.startsWith('no-cache='),
    )
  ) {
    return 0;
  }
  for (const directive of directives) {
    const match = /^max-age\s*=\s*"?(\d+)"?$/.exec(directive);
    if (match) {
      return Math.min(Number(match[1]), CLIENT_METADATA_MAX_CACHE_SECONDS);
    }
  }
  return 0;
}

/**
 * Whether `redirectUri` may receive the authorization response: an exact
 * match with the document, or (RFC 8252 §7.3) a loopback URI the document
 * lists, on any port.
 */
export function isAllowedRedirect(
  client: OAuthClient,
  redirectUri: string,
): boolean {
  if (typeof redirectUri !== 'string') return false;
  const candidate = parseRedirectUri(redirectUri);
  if (!candidate) return false;
  if (client.redirectUris.includes(redirectUri)) return true;
  if (candidate.protocol !== 'http:' || candidate.href !== redirectUri) {
    return false;
  }
  return client.redirectUris.some((registered) => {
    const url = parseRedirectUri(registered);
    return (
      url !== null &&
      url.protocol === 'http:' &&
      url.hostname === candidate.hostname &&
      url.pathname === candidate.pathname &&
      url.search === candidate.search
    );
  });
}

// ---------------------------------------------------------------------------
// Resolver
// ---------------------------------------------------------------------------

interface CacheEntry {
  client: OAuthClient;
  expiresAt: number;
}

@Injectable()
export class ClientMetadataResolver {
  private readonly lookup: LookupFunction;
  private readonly fetchDocument: FetchDocument;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly config: ConfigService,
    @Optional() @Inject(CLIENT_METADATA_LOOKUP) lookup?: LookupFunction,
    @Optional() @Inject(CLIENT_METADATA_FETCH) fetchDocument?: FetchDocument,
  ) {
    this.lookup = createSafeLookup(lookup ?? dnsLookup);
    this.fetchDocument = fetchDocument ?? fetchClientDocument;
  }

  /** Fetches and validates a CIMD client. Throws OAuthClientError. */
  async resolve(clientId: string): Promise<OAuthClient> {
    const settings = readOAuthSettings(this.config);
    if (!settings) throw new OAuthClientError('unsupported_client');
    const url = parseClientIdUrl(clientId);
    if (!settings.allowedClientHosts.includes(url.hostname)) {
      throw new OAuthClientError('unsupported_client');
    }

    const cached = this.readCache(clientId);
    if (cached) return cached;

    let document: FetchedDocument;
    try {
      document = await this.fetchDocument(url, {
        lookup: this.lookup,
        timeoutMs: CLIENT_METADATA_TIMEOUT_MS,
        maxBytes: CLIENT_METADATA_MAX_BYTES,
      });
    } catch (cause) {
      throw new OAuthClientError('metadata_unavailable', { cause });
    }
    if (document.status !== 200) {
      throw new OAuthClientError('metadata_unavailable', {
        cause: new Error(`Client metadata answered HTTP ${document.status}`),
      });
    }

    const client = parseClientDocument(clientId, url.hostname, document.body);
    this.writeCache(clientId, client, cacheTtlSeconds(document.cacheControl));
    return client;
  }

  private readCache(clientId: string): OAuthClient | null {
    const entry = this.cache.get(clientId);
    if (!entry) return null;
    if (entry.expiresAt > Date.now()) return entry.client;
    this.cache.delete(clientId);
    return null;
  }

  private writeCache(
    clientId: string,
    client: OAuthClient,
    ttlSeconds: number,
  ): void {
    if (ttlSeconds <= 0) return;
    this.cache.delete(clientId);
    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next();
      if (!oldest.done) this.cache.delete(oldest.value);
    }
    this.cache.set(clientId, {
      client,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }
}
