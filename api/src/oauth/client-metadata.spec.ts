import { EventEmitter } from 'node:events';
import type { LookupAddress, LookupOptions } from 'node:dns';
import type { IncomingMessage } from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { PassThrough } from 'node:stream';
import type { ConfigService } from '@nestjs/config';
import {
  CLIENT_METADATA_MAX_BYTES,
  CLIENT_METADATA_TIMEOUT_MS,
  ClientMetadataResolver,
  createSafeLookup,
  fetchClientDocument,
  isAllowedRedirect,
  isPublicAddress,
  type FetchDocument,
  type FetchedDocument,
  type OAuthClient,
} from './client-metadata';
import { OAuthClientError, type OAuthClientErrorReason } from './oauth-errors';

const CHATGPT_ID = 'https://chatgpt.com/oauth/client.json';
const CHATGPT_REDIRECT =
  'https://chatgpt.com/connector_platform_oauth_redirect';
const CLAUDE_CODE_ID = 'https://claude.ai/oauth/claude-code-client-metadata';
const PUBLIC_IPV4 = '104.18.32.47';
const PUBLIC_IPV6 = '2606:4700::6810:1';

type LookupCallback = Parameters<LookupFunction>[2];

function config(env: Record<string, string | undefined> = {}): ConfigService {
  const values: Record<string, string | undefined> = {
    OAUTH_ISSUER: 'https://api.example.com',
    MCP_RESOURCE_URL: 'https://mcp.example.com/mcp',
    ...env,
  };
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

function fakeLookup(...addresses: string[]) {
  return jest.fn<void, Parameters<LookupFunction>>(
    (_hostname, options, callback) => {
      const all: LookupAddress[] = addresses.map((address) => ({
        address,
        family: isIP(address),
      }));
      if (options.all) callback(null, all);
      else callback(null, all[0].address, all[0].family);
    },
  );
}

interface FakeResponse {
  status?: number;
  body?: string;
  cacheControl?: string;
}

/**
 * Stands in for the HTTPS fetcher. Like node:https, it only "connects" after
 * resolving the host through the guarded lookup the resolver hands it.
 */
function fakeFetch(...responses: FakeResponse[]) {
  let call = 0;
  return jest.fn<Promise<FetchedDocument>, Parameters<FetchDocument>>(
    async (url, { lookup }) => {
      await new Promise<void>((resolve, reject) => {
        lookup(url.hostname, { all: true }, (err) =>
          err ? reject(err) : resolve(),
        );
      });
      const response = responses[Math.min(call++, responses.length - 1)];
      return {
        status: response.status ?? 200,
        body: response.body ?? '',
        cacheControl: response.cacheControl,
      };
    },
  );
}

function chatgptDocument(overrides: Record<string, unknown> = {}) {
  return {
    client_id: CHATGPT_ID,
    client_name: 'ChatGPT',
    redirect_uris: [CHATGPT_REDIRECT],
    token_endpoint_auth_method: 'none',
    ...overrides,
  };
}

function setup({
  responses = [{ body: JSON.stringify(chatgptDocument()) }],
  addresses = [PUBLIC_IPV4],
  env = {},
}: {
  responses?: FakeResponse[];
  addresses?: string[];
  env?: Record<string, string | undefined>;
} = {}) {
  const lookup = fakeLookup(...addresses);
  const fetchDocument = fakeFetch(...responses);
  const resolver = new ClientMetadataResolver(
    config(env),
    lookup,
    fetchDocument,
  );
  return { resolver, lookup, fetchDocument };
}

async function expectClientError(
  promise: Promise<unknown>,
  reason: OAuthClientErrorReason,
): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(OAuthClientError);
  await expect(promise).rejects.toMatchObject({ reason });
}

function paddedBody(bytes: number): string {
  const base = JSON.stringify(chatgptDocument({ padding: '' }));
  return JSON.stringify(
    chatgptDocument({ padding: 'x'.repeat(bytes - base.length) }),
  );
}

describe('ClientMetadataResolver.resolve', () => {
  it('accepts the ChatGPT client metadata document', async () => {
    const { resolver, lookup, fetchDocument } = setup();

    await expect(resolver.resolve(CHATGPT_ID)).resolves.toEqual({
      clientId: CHATGPT_ID,
      clientName: 'ChatGPT',
      clientHost: 'chatgpt.com',
      redirectUris: [CHATGPT_REDIRECT],
    });
    expect(fetchDocument).toHaveBeenCalledTimes(1);
    const [url, options] = fetchDocument.mock.calls[0];
    expect(url.href).toBe(CHATGPT_ID);
    expect(options).toMatchObject({
      timeoutMs: 5000,
      maxBytes: 5120,
    });
    expect(lookup).toHaveBeenCalledWith(
      'chatgpt.com',
      expect.anything(),
      expect.any(Function),
    );
  });

  it('accepts Claude Code loopback redirect URIs', async () => {
    const document = {
      client_id: CLAUDE_CODE_ID,
      client_name: 'Claude Code',
      redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'],
    };
    const { resolver } = setup({
      responses: [{ body: JSON.stringify(document) }],
    });

    await expect(resolver.resolve(CLAUDE_CODE_ID)).resolves.toEqual({
      clientId: CLAUDE_CODE_ID,
      clientName: 'Claude Code',
      clientHost: 'claude.ai',
      redirectUris: ['http://localhost/callback', 'http://127.0.0.1/callback'],
    });
  });

  it.each([
    ['an http: URL', 'http://chatgpt.com/oauth/client.json'],
    ['a non-443 port', 'https://chatgpt.com:8443/oauth/client.json'],
    ['an explicit port 443', 'https://chatgpt.com:443/oauth/client.json'],
    ['credentials', 'https://user:secret@chatgpt.com/oauth/client.json'],
    ['a username', 'https://user@chatgpt.com/oauth/client.json'],
    ['a fragment', 'https://chatgpt.com/oauth/client.json#section'],
    ['an empty fragment', 'https://chatgpt.com/oauth/client.json#'],
    ['no path', 'https://chatgpt.com/'],
    ['dot segments', 'https://chatgpt.com/oauth/../client.json'],
    ['an uppercase host', 'https://ChatGPT.com/oauth/client.json'],
    ['surrounding whitespace', ` ${CHATGPT_ID}`],
    ['not a URL', 'chatgpt'],
    ['an empty string', ''],
    ['an oversized URL', `https://chatgpt.com/${'a'.repeat(2048)}`],
  ])('rejects a client_id with %s', async (_label, clientId) => {
    const { resolver, lookup, fetchDocument } = setup();

    await expectClientError(resolver.resolve(clientId), 'invalid_client_id');
    expect(lookup).not.toHaveBeenCalled();
    expect(fetchDocument).not.toHaveBeenCalled();
  });

  it.each([
    'https://evil.example/oauth/client.json',
    'https://chatgpt.com.evil.example/oauth/client.json',
    'https://api.chatgpt.com/oauth/client.json',
    'https://chatgpt.com./oauth/client.json',
  ])('rejects %s, whose host is not allowlisted', async (clientId) => {
    const { resolver, lookup, fetchDocument } = setup();

    await expectClientError(resolver.resolve(clientId), 'unsupported_client');
    expect(lookup).not.toHaveBeenCalled();
    expect(fetchDocument).not.toHaveBeenCalled();
  });

  it('uses OAUTH_ALLOWED_CLIENT_HOSTS', async () => {
    const { resolver, fetchDocument } = setup({
      env: { OAUTH_ALLOWED_CLIENT_HOSTS: 'claude.ai' },
    });

    await expectClientError(resolver.resolve(CHATGPT_ID), 'unsupported_client');
    expect(fetchDocument).not.toHaveBeenCalled();
  });

  it('rejects IP-literal hosts even when allowlisted', async () => {
    // Node skips the custom lookup for IP literals, so they must never reach
    // the fetcher.
    const { resolver, lookup, fetchDocument } = setup({
      env: { OAUTH_ALLOWED_CLIENT_HOSTS: '93.184.216.34,[2606:4700::1]' },
    });

    await expectClientError(
      resolver.resolve('https://93.184.216.34/client.json'),
      'invalid_client_id',
    );
    await expectClientError(
      resolver.resolve('https://[2606:4700::1]/client.json'),
      'invalid_client_id',
    );
    expect(lookup).not.toHaveBeenCalled();
    expect(fetchDocument).not.toHaveBeenCalled();
  });

  it.each(['127.0.0.1', '10.0.0.1', '169.254.169.254', '::1', 'fd00::1'])(
    'refuses to connect when the host resolves to %s',
    async (address) => {
      const { resolver, lookup } = setup({ addresses: [address] });

      await expectClientError(
        resolver.resolve(CHATGPT_ID),
        'metadata_unavailable',
      );
      expect(lookup).toHaveBeenCalledTimes(1);
    },
  );

  it('refuses to connect when any resolved address is private', async () => {
    const { resolver } = setup({ addresses: [PUBLIC_IPV4, '10.0.0.1'] });

    await expectClientError(
      resolver.resolve(CHATGPT_ID),
      'metadata_unavailable',
    );
  });

  it('accepts a body of exactly 5120 bytes', async () => {
    const body = paddedBody(CLIENT_METADATA_MAX_BYTES);
    expect(Buffer.byteLength(body)).toBe(5120);
    const { resolver } = setup({ responses: [{ body }] });

    await expect(resolver.resolve(CHATGPT_ID)).resolves.toMatchObject({
      clientId: CHATGPT_ID,
    });
  });

  it('rejects a body over 5120 bytes', async () => {
    const body = paddedBody(CLIENT_METADATA_MAX_BYTES + 1);
    expect(Buffer.byteLength(body)).toBe(5121);
    const { resolver } = setup({ responses: [{ body }] });

    await expectClientError(resolver.resolve(CHATGPT_ID), 'invalid_metadata');
  });

  it.each([
    ['a different client_id', { client_id: CLAUDE_CODE_ID }],
    ['a client_id with a trailing slash', { client_id: `${CHATGPT_ID}/` }],
    ['no client_id', { client_id: undefined }],
  ])('rejects a document with %s', async (_label, overrides) => {
    const { resolver } = setup({
      responses: [{ body: JSON.stringify(chatgptDocument(overrides)) }],
    });

    await expectClientError(resolver.resolve(CHATGPT_ID), 'invalid_metadata');
  });

  it.each([
    ['empty redirect_uris', []],
    ['missing redirect_uris', undefined],
    ['non-array redirect_uris', CHATGPT_REDIRECT],
    ['only non-string redirect URIs', [42, null]],
    ['only a javascript: redirect URI', ['javascript:alert(1)']],
    ['only a non-loopback http: redirect URI', ['http://evil.example/cb']],
    ['only a redirect URI with a fragment', [`${CHATGPT_REDIRECT}#x`]],
    ['only a redirect URI with credentials', ['https://u:p@chatgpt.com/cb']],
  ])('rejects a document with %s', async (_label, redirectUris) => {
    const { resolver } = setup({
      responses: [
        {
          body: JSON.stringify(
            chatgptDocument({ redirect_uris: redirectUris }),
          ),
        },
      ],
    });

    await expectClientError(resolver.resolve(CHATGPT_ID), 'invalid_metadata');
  });

  it('drops unusable redirect URIs and keeps the rest', async () => {
    const { resolver } = setup({
      responses: [
        {
          body: JSON.stringify(
            chatgptDocument({
              redirect_uris: ['javascript:alert(1)', 42, CHATGPT_REDIRECT],
            }),
          ),
        },
      ],
    });

    await expect(resolver.resolve(CHATGPT_ID)).resolves.toMatchObject({
      redirectUris: [CHATGPT_REDIRECT],
    });
  });

  it.each([
    ['malformed JSON', '{"client_id":'],
    ['a JSON array', '[]'],
    ['JSON null', 'null'],
  ])('rejects %s', async (_label, body) => {
    const { resolver } = setup({ responses: [{ body }] });

    await expectClientError(resolver.resolve(CHATGPT_ID), 'invalid_metadata');
  });

  it.each([301, 302, 404, 500])(
    'rejects an HTTP %i response without following it',
    async (status) => {
      const { resolver, fetchDocument } = setup({
        responses: [{ status, body: JSON.stringify(chatgptDocument()) }],
      });

      await expectClientError(
        resolver.resolve(CHATGPT_ID),
        'metadata_unavailable',
      );
      expect(fetchDocument).toHaveBeenCalledTimes(1);
    },
  );

  it('reports fetch failures as metadata_unavailable', async () => {
    const lookup = fakeLookup(PUBLIC_IPV4);
    const fetchDocument = jest
      .fn<Promise<FetchedDocument>, Parameters<FetchDocument>>()
      .mockRejectedValue(new Error('Client metadata request timed out'));
    const resolver = new ClientMetadataResolver(
      config(),
      lookup,
      fetchDocument,
    );

    await expectClientError(
      resolver.resolve(CHATGPT_ID),
      'metadata_unavailable',
    );
  });

  it.each([
    ['missing', undefined],
    ['blank', '   '],
    ['not a string', 42],
  ])('falls back to the host when client_name is %s', async (_l, name) => {
    const { resolver } = setup({
      responses: [
        { body: JSON.stringify(chatgptDocument({ client_name: name })) },
      ],
    });

    await expect(resolver.resolve(CHATGPT_ID)).resolves.toMatchObject({
      clientName: 'chatgpt.com',
    });
  });

  it('strips control and bidi characters from client_name and caps it', async () => {
    const { resolver } = setup({
      responses: [
        {
          body: JSON.stringify(
            chatgptDocument({
              client_name: `  Chat\u0000G\u202ePT\n${'x'.repeat(200)}  `,
            }),
          ),
        },
      ],
    });

    const client = await resolver.resolve(CHATGPT_ID);
    expect(client.clientName.startsWith('ChatGPT')).toBe(true);
    expect(client.clientName).toHaveLength(100);
  });

  it('rejects every client when OAuth is disabled', async () => {
    const { resolver, fetchDocument } = setup({
      env: { MCP_RESOURCE_URL: undefined },
    });

    await expect(resolver.resolve(CHATGPT_ID)).rejects.toBeInstanceOf(
      OAuthClientError,
    );
    expect(fetchDocument).not.toHaveBeenCalled();
  });

  describe('caching', () => {
    const NOW = new Date('2026-12-18T12:00:00.000Z').getTime();

    beforeEach(() => {
      jest.useFakeTimers({ now: NOW });
    });
    afterEach(() => jest.useRealTimers());

    function cachedSetup(cacheControl?: string) {
      return setup({
        responses: [{ body: JSON.stringify(chatgptDocument()), cacheControl }],
      });
    }

    it('reuses a document for its Cache-Control max-age', async () => {
      const { resolver, fetchDocument } = cachedSetup('public, max-age=300');

      await resolver.resolve(CHATGPT_ID);
      jest.setSystemTime(NOW + 299_000);
      await resolver.resolve(CHATGPT_ID);
      expect(fetchDocument).toHaveBeenCalledTimes(1);

      jest.setSystemTime(NOW + 300_000);
      await resolver.resolve(CHATGPT_ID);
      expect(fetchDocument).toHaveBeenCalledTimes(2);
    });

    it('caps the cache lifetime at 24 hours', async () => {
      const { resolver, fetchDocument } = cachedSetup('max-age=604800');

      await resolver.resolve(CHATGPT_ID);
      jest.setSystemTime(NOW + 86_399_000);
      await resolver.resolve(CHATGPT_ID);
      expect(fetchDocument).toHaveBeenCalledTimes(1);

      jest.setSystemTime(NOW + 86_400_000);
      await resolver.resolve(CHATGPT_ID);
      expect(fetchDocument).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['no Cache-Control', undefined],
      ['no-store', 'no-store, max-age=600'],
      ['no-cache', 'max-age=600, no-cache'],
      ['max-age=0', 'max-age=0'],
      ['an invalid max-age', 'max-age=soon'],
    ])('does not cache with %s', async (_label, cacheControl) => {
      const { resolver, fetchDocument } = cachedSetup(cacheControl);

      await resolver.resolve(CHATGPT_ID);
      await resolver.resolve(CHATGPT_ID);
      expect(fetchDocument).toHaveBeenCalledTimes(2);
    });

    it('does not cache failures', async () => {
      const { resolver, fetchDocument } = setup({
        responses: [
          { status: 500, cacheControl: 'max-age=600' },
          { body: JSON.stringify(chatgptDocument()) },
        ],
      });

      await expect(resolver.resolve(CHATGPT_ID)).rejects.toBeInstanceOf(
        OAuthClientError,
      );
      await expect(resolver.resolve(CHATGPT_ID)).resolves.toMatchObject({
        clientId: CHATGPT_ID,
      });
      expect(fetchDocument).toHaveBeenCalledTimes(2);
    });

    it('stops serving a cached client once its host leaves the allowlist', async () => {
      const values: Record<string, string | undefined> = {
        OAUTH_ISSUER: 'https://api.example.com',
        MCP_RESOURCE_URL: 'https://mcp.example.com/mcp',
      };
      const resolver = new ClientMetadataResolver(
        { get: (key: string) => values[key] } as unknown as ConfigService,
        fakeLookup(PUBLIC_IPV4),
        fakeFetch({
          body: JSON.stringify(chatgptDocument()),
          cacheControl: 'max-age=600',
        }),
      );

      await resolver.resolve(CHATGPT_ID);
      values.OAUTH_ALLOWED_CLIENT_HOSTS = 'claude.ai';
      await expectClientError(
        resolver.resolve(CHATGPT_ID),
        'unsupported_client',
      );
    });
  });
});

describe('isAllowedRedirect', () => {
  const client: OAuthClient = {
    clientId: CLAUDE_CODE_ID,
    clientName: 'Claude',
    clientHost: 'claude.ai',
    redirectUris: [
      'https://claude.ai/api/mcp/auth_callback',
      'http://localhost/callback',
      'http://127.0.0.1/callback',
    ],
  };

  it.each([
    'https://claude.ai/api/mcp/auth_callback',
    'http://localhost/callback',
    'http://localhost:53682/callback',
    'http://127.0.0.1:1234/callback',
  ])('allows %s', (redirectUri) => {
    expect(isAllowedRedirect(client, redirectUri)).toBe(true);
  });

  it.each([
    'https://claude.ai/api/mcp/auth_callback/x',
    'https://claude.ai/api/mcp/auth_callback?x=1',
    'https://claude.ai/api/mcp/auth_callback#x',
    'https://claude.ai:8443/api/mcp/auth_callback',
    'http://localhost:53682/other',
    'http://localhost:53682/callback?x=1',
    'http://localhost:53682/callback#x',
    'http://localhost:53682/callback/../callback',
    'http://LOCALHOST:53682/callback',
    'http://user@localhost:53682/callback',
    'http://[::1]:53682/callback',
    'https://localhost:53682/callback',
    'http://localhost.evil.example:53682/callback',
    'javascript:alert(1)',
    'not a url',
    '',
  ])('rejects %s', (redirectUri) => {
    expect(isAllowedRedirect(client, redirectUri)).toBe(false);
  });

  it('only relaxes the port for loopback URIs the document lists', () => {
    const httpsOnly: OAuthClient = {
      ...client,
      redirectUris: ['https://claude.ai/api/mcp/auth_callback'],
    };
    expect(
      isAllowedRedirect(httpsOnly, 'http://localhost:53682/callback'),
    ).toBe(false);
  });
});

describe('isPublicAddress', () => {
  it.each([
    PUBLIC_IPV4,
    '8.8.8.8',
    '172.15.255.255',
    '172.32.0.0',
    '100.63.255.255',
    '100.128.0.0',
    '169.253.255.255',
    PUBLIC_IPV6,
    '2a00:1450:4001:80b::200e',
  ])('treats %s as public', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    // IPv4 special-purpose ranges
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '100.127.255.255',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.1',
    '192.0.2.1',
    '192.88.99.1',
    '192.168.1.1',
    '198.18.0.1',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
    // IPv6 special-purpose ranges
    '::',
    '::1',
    '::7f00:1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:10.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:8.8.8.8',
    '64:ff9b::a00:1',
    '64:ff9b:1::1',
    '100::1',
    '2001::1',
    '2001:db8::1',
    '2002:7f00:1::1',
    '3fff::1',
    'fc00::1',
    'fd00::1',
    'fe80::1',
    'fe80::1%eth0',
    'fec0::1',
    'ff02::1',
    // Outside global unicast (2000::/3) without a specific rule
    '4000::1',
    // Zone ids, even on an otherwise public address
    `${PUBLIC_IPV6}%eth0`,
    // Not addresses at all
    'chatgpt.com',
    '',
  ])('refuses %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe('createSafeLookup', () => {
  function run(
    lookup: LookupFunction,
    options: LookupOptions,
  ): Promise<Parameters<LookupCallback>> {
    return new Promise((resolve) => {
      lookup('chatgpt.com', options, (...args) => resolve(args));
    });
  }

  it('answers single-address lookups with the first public address', async () => {
    const base = fakeLookup(PUBLIC_IPV4, PUBLIC_IPV6);

    await expect(run(createSafeLookup(base), { family: 0 })).resolves.toEqual([
      null,
      PUBLIC_IPV4,
      4,
    ]);
    expect(base).toHaveBeenCalledWith(
      'chatgpt.com',
      expect.objectContaining({ all: true }),
      expect.any(Function),
    );
  });

  it('answers all-address lookups with every address', async () => {
    const base = fakeLookup(PUBLIC_IPV4, PUBLIC_IPV6);

    await expect(run(createSafeLookup(base), { all: true })).resolves.toEqual([
      null,
      [
        { address: PUBLIC_IPV4, family: 4 },
        { address: PUBLIC_IPV6, family: 6 },
      ],
    ]);
  });

  it.each([
    ['a private address', [PUBLIC_IPV4, '192.168.0.10']],
    ['a mapped loopback address', ['::ffff:127.0.0.1']],
    ['no addresses', []],
  ])('refuses a host resolving to %s', async (_label, addresses) => {
    const [err] = await run(createSafeLookup(fakeLookup(...addresses)), {
      all: true,
    });
    expect(err).toBeInstanceOf(Error);
    expect(err?.code).toBe('ERR_OAUTH_CLIENT_ADDRESS');
  });

  it('passes DNS errors through', async () => {
    const failure = Object.assign(new Error('getaddrinfo ENOTFOUND'), {
      code: 'ENOTFOUND',
    });
    const base = jest.fn<void, Parameters<LookupFunction>>(
      (_host, _options, callback) => callback(failure, []),
    );

    const [err] = await run(createSafeLookup(base), {});
    expect(err).toBe(failure);
  });
});

describe('fetchClientDocument', () => {
  const URL_UNDER_TEST = new URL(CHATGPT_ID);
  const lookup = createSafeLookup(fakeLookup(PUBLIC_IPV4));

  class FakeRequest extends EventEmitter {
    end = jest.fn();
    destroy = jest.fn();
  }

  function mockHttps() {
    const request = new FakeRequest();
    let onResponse: ((res: IncomingMessage) => void) | undefined;
    const spy = jest.spyOn(https, 'request').mockImplementation(((
      _url: URL,
      _options: https.RequestOptions,
      callback: (res: IncomingMessage) => void,
    ) => {
      onResponse = callback;
      return request;
    }) as unknown as typeof https.request);
    const respond = ({
      status = 200,
      headers = {},
      remoteAddress = PUBLIC_IPV4,
    }: {
      status?: number;
      headers?: Record<string, string>;
      remoteAddress?: string;
    } = {}) => {
      const response = Object.assign(new PassThrough(), {
        statusCode: status,
        headers,
        socket: { remoteAddress },
      });
      onResponse?.(response as unknown as IncomingMessage);
      return response;
    };
    return { request, spy, respond };
  }

  function fetchIt() {
    return fetchClientDocument(URL_UNDER_TEST, {
      lookup,
      timeoutMs: CLIENT_METADATA_TIMEOUT_MS,
      maxBytes: CLIENT_METADATA_MAX_BYTES,
    });
  }

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('fetches through the guarded lookup with a private agent', async () => {
    const { request, spy, respond } = mockHttps();

    const pending = fetchIt();
    const response = respond({ headers: { 'cache-control': 'max-age=60' } });
    response.write('{"client_id":');
    response.end('"x"}');

    await expect(pending).resolves.toEqual({
      status: 200,
      body: '{"client_id":"x"}',
      cacheControl: 'max-age=60',
    });
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, options] = spy.mock.calls[0] as unknown as [
      URL,
      https.RequestOptions,
    ];
    expect(url).toBe(URL_UNDER_TEST);
    expect(options).toMatchObject({ method: 'GET', lookup });
    expect(options.agent).toBeInstanceOf(https.Agent);
    expect(request.end).toHaveBeenCalled();
  });

  it('identifies itself with a fixed User-Agent', async () => {
    const { spy, respond } = mockHttps();

    const pending = fetchIt();
    respond().end('{}');
    await pending;

    const [, options] = spy.mock.calls[0] as unknown as [
      URL,
      https.RequestOptions,
    ];
    expect(options.headers).toEqual({
      accept: 'application/json',
      'user-agent': 'SystemVitals-OAuth/1',
    });
  });

  it('returns a redirect status without following it', async () => {
    const { request, spy, respond } = mockHttps();

    const pending = fetchIt();
    respond({ status: 302, headers: { location: 'http://169.254.169.254/' } });

    await expect(pending).resolves.toEqual({
      status: 302,
      body: '',
      cacheControl: undefined,
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(request.destroy).toHaveBeenCalled();
  });

  it('aborts a body that grows past the byte limit', async () => {
    const { request, respond } = mockHttps();

    const pending = fetchIt();
    const response = respond();
    response.write('x'.repeat(CLIENT_METADATA_MAX_BYTES));
    response.write('x');

    await expect(pending).rejects.toThrow(/too large/);
    expect(request.destroy).toHaveBeenCalled();
  });

  it('refuses a declared Content-Length over the byte limit', async () => {
    const { request, respond } = mockHttps();

    const pending = fetchIt();
    respond({ headers: { 'content-length': '5121' } });

    await expect(pending).rejects.toThrow(/too large/);
    expect(request.destroy).toHaveBeenCalled();
  });

  it('refuses a response whose socket peer is not public', async () => {
    const { request, respond } = mockHttps();

    const pending = fetchIt();
    respond({ remoteAddress: '10.0.0.1' });

    await expect(pending).rejects.toThrow(/non-public/);
    expect(request.destroy).toHaveBeenCalled();
  });

  it('gives up after the timeout', async () => {
    jest.useFakeTimers();
    const { request } = mockHttps();

    const pending = fetchIt();
    jest.advanceTimersByTime(CLIENT_METADATA_TIMEOUT_MS);

    await expect(pending).rejects.toThrow(/timed out/);
    expect(request.destroy).toHaveBeenCalled();
  });

  it('rejects on request errors', async () => {
    const { request } = mockHttps();

    const pending = fetchIt();
    request.emit('error', new Error('connect ECONNREFUSED'));

    await expect(pending).rejects.toThrow(/ECONNREFUSED/);
  });
});
