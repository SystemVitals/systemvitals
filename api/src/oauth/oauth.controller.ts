import { Controller, Get, NotFoundException, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import {
  OAUTH_SCOPE,
  readOAuthSettings,
  type OAuthSettings,
} from './oauth-config';

/** RFC 8414 authorization server metadata. */
export interface AuthorizationServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  revocation_endpoint: string;
  response_types_supported: string[];
  grant_types_supported: string[];
  code_challenge_methods_supported: string[];
  token_endpoint_auth_methods_supported: string[];
  client_id_metadata_document_supported: boolean;
  authorization_response_iss_parameter_supported: boolean;
  scopes_supported: string[];
}

export function authorizationServerMetadata({
  issuer,
}: OAuthSettings): AuthorizationServerMetadata {
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    // Public clients only; Claude uses CIMD only when "none" is listed.
    token_endpoint_auth_methods_supported: ['none'],
    client_id_metadata_document_supported: true,
    // ChatGPT uses its stable redirect only when `iss` is returned (RFC 9207).
    authorization_response_iss_parameter_supported: true,
    scopes_supported: [OAUTH_SCOPE],
  };
}

/**
 * OAuth 2.1 authorization server endpoints. Every route answers 404 while
 * OAuth is disabled (MCP_RESOURCE_URL or OAUTH_ISSUER unset).
 */
@UseGuards(ThrottlerGuard)
@Controller()
export class OAuthController {
  constructor(private readonly config: ConfigService) {}

  // Static and cheap; clients discover it from shared egress IPs.
  @SkipThrottle()
  @Get('.well-known/oauth-authorization-server')
  metadata(): AuthorizationServerMetadata {
    return authorizationServerMetadata(this.settings());
  }

  private settings(): OAuthSettings {
    const settings = readOAuthSettings(this.config);
    if (!settings) throw new NotFoundException();
    return settings;
  }
}
