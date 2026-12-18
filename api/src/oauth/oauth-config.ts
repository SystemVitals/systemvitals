import type { ConfigService } from '@nestjs/config';

export const OAUTH_SCOPE = 'health:read';

export const OAUTH_TTL = {
  accessSeconds: 3600,
  refreshIdleSeconds: 2_592_000,
  codeSeconds: 60,
  requestSeconds: 600,
  refreshReuseGraceSeconds: 10,
} as const;

export const DEFAULT_OAUTH_CLIENT_HOSTS = 'claude.ai,chatgpt.com';

/** Same fallback as AuthController.appUrl(). */
export const DEFAULT_APP_URL = 'http://localhost:9999';

export interface OAuthSettings {
  issuer: string;
  resource: string;
  allowedClientHosts: readonly string[];
  appUrl: string;
}

function readTrimmed(cfg: ConfigService, key: string): string {
  return cfg.get<string>(key)?.trim() ?? '';
}

function withoutTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/**
 * Returns null (OAuth disabled, endpoints 404) unless both MCP_RESOURCE_URL
 * and OAUTH_ISSUER are set.
 */
export function readOAuthSettings(cfg: ConfigService): OAuthSettings | null {
  const resource = readTrimmed(cfg, 'MCP_RESOURCE_URL');
  const issuer = withoutTrailingSlash(readTrimmed(cfg, 'OAUTH_ISSUER'));
  if (!resource || !issuer) return null;
  const hosts = (
    readTrimmed(cfg, 'OAUTH_ALLOWED_CLIENT_HOSTS') || DEFAULT_OAUTH_CLIENT_HOSTS
  )
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  return {
    issuer,
    resource,
    allowedClientHosts: hosts,
    appUrl:
      withoutTrailingSlash(readTrimmed(cfg, 'APP_URL')) || DEFAULT_APP_URL,
  };
}
