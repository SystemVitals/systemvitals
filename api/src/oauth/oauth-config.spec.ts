import type { ConfigService } from '@nestjs/config';
import { readOAuthSettings } from './oauth-config';

const ISSUER = 'https://api.example.com';
const RESOURCE = 'https://mcp.example.com/mcp';

function config(env: Record<string, string | undefined>): ConfigService {
  return { get: (key: string) => env[key] } as unknown as ConfigService;
}

describe('readOAuthSettings', () => {
  it.each([
    ['MCP_RESOURCE_URL unset', { OAUTH_ISSUER: ISSUER }],
    ['MCP_RESOURCE_URL blank', { OAUTH_ISSUER: ISSUER, MCP_RESOURCE_URL: ' ' }],
    ['OAUTH_ISSUER unset', { MCP_RESOURCE_URL: RESOURCE }],
    ['OAUTH_ISSUER blank', { OAUTH_ISSUER: '  ', MCP_RESOURCE_URL: RESOURCE }],
    ['both unset', {}],
  ])('returns null when %s', (_label, env) => {
    expect(readOAuthSettings(config(env))).toBeNull();
  });

  it('returns trimmed settings with the default client hosts', () => {
    expect(
      readOAuthSettings(
        config({
          OAUTH_ISSUER: ` ${ISSUER} `,
          MCP_RESOURCE_URL: ` ${RESOURCE} `,
          APP_URL: ' https://app.example.com ',
        }),
      ),
    ).toEqual({
      issuer: ISSUER,
      resource: RESOURCE,
      allowedClientHosts: ['claude.ai', 'chatgpt.com'],
      appUrl: 'https://app.example.com',
    });
  });

  it('uses the default client hosts when the list is blank', () => {
    const settings = readOAuthSettings(
      config({
        OAUTH_ISSUER: ISSUER,
        MCP_RESOURCE_URL: RESOURCE,
        OAUTH_ALLOWED_CLIENT_HOSTS: '  ',
      }),
    );
    expect(settings?.allowedClientHosts).toEqual(['claude.ai', 'chatgpt.com']);
  });

  it('trims, lowercases and drops empty client hosts', () => {
    const settings = readOAuthSettings(
      config({
        OAUTH_ISSUER: ISSUER,
        MCP_RESOURCE_URL: RESOURCE,
        OAUTH_ALLOWED_CLIENT_HOSTS: ' Claude.AI , ,ChatGPT.com,, ',
      }),
    );
    expect(settings?.allowedClientHosts).toEqual(['claude.ai', 'chatgpt.com']);
  });

  it.each([
    ['unset', undefined],
    ['blank', '   '],
  ])('falls back to the local app URL when APP_URL is %s', (_label, appUrl) => {
    const settings = readOAuthSettings(
      config({
        OAUTH_ISSUER: ISSUER,
        MCP_RESOURCE_URL: RESOURCE,
        APP_URL: appUrl,
      }),
    );
    expect(settings?.appUrl).toBe('http://localhost:9999');
  });

  it('strips trailing slashes from the issuer and app URL', () => {
    const settings = readOAuthSettings(
      config({
        OAUTH_ISSUER: `${ISSUER}/`,
        MCP_RESOURCE_URL: RESOURCE,
        APP_URL: 'https://app.example.com//',
      }),
    );
    expect(settings?.issuer).toBe(ISSUER);
    expect(settings?.appUrl).toBe('https://app.example.com');
  });
});
