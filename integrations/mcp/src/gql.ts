/**
 * Minimal GraphQL client for the SystemVitals API.
 * Sends bearer-token authenticated POST requests to the GraphQL endpoint.
 *
 * IMPORTANT: This module NEVER imports @systemvitals/database or touches the DB.
 */

export type Gql = (
  query: string,
  variables?: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

/**
 * The API rejected the bearer credential itself (HTTP 401 or a first GraphQL
 * error with `extensions.code === "UNAUTHENTICATED"`), for example a revoked or
 * expired token. The message is the normalized, user-facing one.
 */
export class CredentialRejectedError extends Error {
  override name = "CredentialRejectedError";
}

/**
 * The API authenticated the credential but refused the operation (HTTP 403, a
 * first GraphQL error with `extensions.code === "FORBIDDEN"` or a forbidden
 * message). The message is the normalized, user-facing one.
 */
export class CredentialForbiddenError extends Error {
  override name = "CredentialForbiddenError";
}

export function normalizeGqlError(error: unknown): Error {
  const message = error instanceof Error ? error.message : "";

  if (/\bcredential (?:has )?expired\b/i.test(message)) {
    return new Error(
      "SystemVitals credential has expired. Create a new agent connection and update SYSTEMVITALS_API_TOKEN.",
    );
  }
  if (/\bcredential (?:was |has been )?revoked\b/i.test(message)) {
    return new Error(
      "SystemVitals credential was revoked. Create a new agent connection and update SYSTEMVITALS_API_TOKEN.",
    );
  }
  if (
    /credential owner account suspended|account.*credential.*suspended/i.test(
      message,
    )
  ) {
    return new Error(
      "The account that owns this SystemVitals credential is suspended. Ask an administrator to restore the account before reconnecting.",
    );
  }
  if (
    /credential (?:organization|project) no longer exists|(?:organization|project).*credential.*no longer exists|(?:organization|project) (?:was )?deleted/i.test(
      message,
    )
  ) {
    return new Error(
      "The organization workspace bound to this SystemVitals credential no longer exists. Connect the agent to an existing organization.",
    );
  }
  if (
    /credential (?:organization|project) is no longer accessible|access to the (?:organization|project) bound to this systemvitals credential was removed|not a member|(?:organization|project) not found|no longer.*access|lost access/i.test(
      message,
    )
  ) {
    return new Error(
      "Access to the organization workspace bound to this SystemVitals credential was removed. Restore the owner's organization membership or create a new agent connection.",
    );
  }

  const missingCapability = message.match(
    /(?:missing(?: required)? capability:\s*|credential is missing\s+)(checks:(?:read|write))/i,
  )?.[1];
  if (missingCapability) {
    const capability = missingCapability.toLowerCase();
    return new Error(
      `This SystemVitals credential is missing ${capability}. Create a connection with the ${capability} capability.`,
    );
  }
  if (/missing.*capabil|capabilit.*required|insufficient.*scope/i.test(message)) {
    return new Error(
      "This SystemVitals credential is missing a required capability. Create a connection with the required access.",
    );
  }
  if (
    /credential is bound to a different (?:organization|project)|different (?:organization|project)|wrong (?:organization|project)|(?:organization|project) scope|scoped to/i.test(
      message,
    )
  ) {
    return new Error(
      "This SystemVitals credential is bound to a different organization workspace. Use the bound organization or connect with a credential for the requested organization.",
    );
  }
  if (/unauthorized|unauthenticated/i.test(message)) {
    return new Error(
      "SystemVitals rejected this credential. Verify SYSTEMVITALS_API_TOKEN or create a new agent connection.",
    );
  }
  if (/check limit|shared.*quota|quota.*reached|maximum.*checks/i.test(message)) {
    return new Error("The account's shared check quota has been reached.");
  }
  if (/forbidden/i.test(message)) {
    return new Error(
      "This credential cannot perform that organization workspace operation.",
    );
  }

  const withoutTokens = message
    .replace(/\bsv[tocr]_[A-Za-z0-9._~-]+\b/g, "[redacted]")
    .replace(/https?:\/\/\S*\/invite\/\S+/gi, "[redacted]");
  return new Error(withoutTokens || "SystemVitals API request failed.");
}

/**
 * Create a Gql function bound to the given API URL and bearer token.
 */
export function makeGql(apiUrl: string, token: string): Gql {
  return async (query: string, variables?: Record<string, unknown>) => {
    let kind: "rejected" | "forbidden" | undefined;
    try {
      const res = await fetch(apiUrl, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ query, variables }),
      });

      if (!res.ok) {
        if (res.status === 401) {
          kind = "rejected";
          throw new Error("Unauthorized");
        }
        if (res.status === 403) {
          kind = "forbidden";
          throw new Error("Forbidden");
        }
        throw new Error(
          `GraphQL request failed: HTTP ${res.status} ${res.statusText}`,
        );
      }

      const json = (await res.json()) as {
        data?: Record<string, unknown>;
        errors?: { message: string; extensions?: { code?: unknown } }[];
      };

      if (json.errors && json.errors.length > 0) {
        const [{ message, extensions }] = json.errors;
        if (extensions?.code === "UNAUTHENTICATED") kind = "rejected";
        else if (extensions?.code === "FORBIDDEN" || /\bforbidden\b/i.test(message)) {
          kind = "forbidden";
        }
        throw new Error(message);
      }

      return json.data ?? {};
    } catch (error) {
      const normalized = normalizeGqlError(error);
      if (kind === "rejected") throw new CredentialRejectedError(normalized.message);
      if (kind === "forbidden") throw new CredentialForbiddenError(normalized.message);
      throw normalized;
    }
  };
}
