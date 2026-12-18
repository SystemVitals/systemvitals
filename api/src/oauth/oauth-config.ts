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

export interface OAuthSettings {
  issuer: string;
  resource: string;
  allowedClientHosts: readonly string[];
  appUrl: string;
}

/** Returns null when MCP_RESOURCE_URL is unset (OAuth disabled). */
export function readOAuthSettings(cfg: ConfigService): OAuthSettings | null {
  const resource = cfg.get<string>('MCP_RESOURCE_URL')?.trim();
  if (!resource) return null;
  const hosts = (
    cfg.get<string>('OAUTH_ALLOWED_CLIENT_HOSTS')?.trim() ||
    DEFAULT_OAUTH_CLIENT_HOSTS
  )
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  return {
    issuer: cfg.get<string>('OAUTH_ISSUER')?.trim() ?? '',
    resource,
    allowedClientHosts: hosts,
    appUrl: cfg.get<string>('APP_URL')?.trim() ?? '',
  };
}
