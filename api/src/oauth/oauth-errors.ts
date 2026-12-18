/**
 * Why a client (or its redirect_uri) cannot be trusted. The authorize
 * endpoint answers these with an error page and never redirects.
 */
export type OAuthClientErrorReason =
  | 'invalid_request'
  | 'invalid_client_id'
  | 'unsupported_client'
  | 'metadata_unavailable'
  | 'invalid_metadata'
  | 'invalid_redirect_uri';

const CLIENT_ERROR_MESSAGES: Record<OAuthClientErrorReason, string> = {
  invalid_request: 'This authorization link is invalid.',
  invalid_client_id: 'This authorization link is invalid.',
  unsupported_client: 'This app is not supported yet.',
  metadata_unavailable: 'This app could not be verified. Try again later.',
  invalid_metadata: 'This app could not be verified.',
  invalid_redirect_uri: 'This authorization link is invalid.',
};

/**
 * The client or redirect_uri is invalid. `message` is safe to show to the
 * user; diagnostic detail, if any, stays in `cause`.
 */
export class OAuthClientError extends Error {
  readonly reason: OAuthClientErrorReason;

  constructor(reason: OAuthClientErrorReason, options?: { cause?: unknown }) {
    super(CLIENT_ERROR_MESSAGES[reason], options);
    this.name = 'OAuthClientError';
    this.reason = reason;
  }
}

export interface OAuthRedirectErrorInit {
  redirectUri: string;
  /** RFC 6749 §4.1.2.1 error code, e.g. `invalid_scope`. */
  error: string;
  description?: string;
  state?: string;
}

/**
 * The client and redirect_uri are trusted, so the error goes back to the
 * client as `redirect_uri?error=…&state=…&iss=…`.
 */
export class OAuthRedirectError extends Error {
  readonly redirectUri: string;
  readonly error: string;
  readonly description?: string;
  readonly state?: string;

  constructor({
    redirectUri,
    error,
    description,
    state,
  }: OAuthRedirectErrorInit) {
    super(description ?? error);
    this.name = 'OAuthRedirectError';
    this.redirectUri = redirectUri;
    this.error = error;
    this.description = description;
    this.state = state;
  }
}

/** RFC 6749 §5.2 error codes the token and revocation endpoints answer. */
export type OAuthTokenErrorCode =
  | 'invalid_request'
  | 'invalid_grant'
  | 'unsupported_grant_type'
  | 'invalid_client';

/** RFC 6749 §5.2 error response body. */
export interface OAuthTokenErrorBody {
  error: OAuthTokenErrorCode;
  error_description?: string;
}

/**
 * A token or revocation request the server refuses. `invalid_client` is a
 * 401, everything else a 400. The description never echoes request input.
 */
export class OAuthTokenError extends Error {
  readonly status: 400 | 401;
  readonly error: OAuthTokenErrorCode;
  readonly description?: string;

  constructor(error: OAuthTokenErrorCode, description?: string) {
    super(description ?? error);
    this.name = 'OAuthTokenError';
    this.error = error;
    this.description = description;
    this.status = error === 'invalid_client' ? 401 : 400;
  }

  toBody(): OAuthTokenErrorBody {
    return this.description === undefined
      ? { error: this.error }
      : { error: this.error, error_description: this.description };
  }
}
