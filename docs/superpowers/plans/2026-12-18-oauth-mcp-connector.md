# OAuth MCP Connector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let any SystemVitals user add `https://mcp.systemvitals.link/mcp` as a custom connector in Claude or ChatGPT, sign in with their SystemVitals account, approve read-only access, and query current outages, check evidence and uptime history.

**Architecture:** The API becomes an OAuth 2.1 authorization server: CIMD clients, PKCE S256, opaque `svo_` access tokens and rotating `svr_` refresh tokens. Consent happens on a frontend page bound to the browser by a cookie. A new hosted mode of `integrations/mcp` serves Protected Resource Metadata and `/mcp`. It accepts only OAuth access tokens and forwards them to `/graphql`, where a `health:read` allowlist exposes three slim operations.

**Tech Stack:** NestJS 11 on Fastify (CommonJS, Jest), Prisma 6 in `database/`, `@modelcontextprotocol/sdk` ^1.32 (ESM, Vitest), Next.js 16 + Apollo Client 4 + shadcn/ui (Vitest).

**Spec:** `docs/superpowers/specs/2026-12-18-oauth-mcp-connector-design.md`

## Global Constraints

- Node.js 22 and npm in every project, with no root workspace. Validation commands are in root `AGENTS.md`.
- API: NestJS on **Fastify**, CommonJS, Jest (`*.spec.ts` units, `test/*.e2e-spec.ts` e2e). MCP: ESM with `.js` import suffixes and Vitest. Frontend: Vitest + Testing Library.
- Prisma: snake_case via `@map`/`@@map`; `cuid()` IDs, except OAuth request IDs, which must be random (see Task 1).
- Scope string: exactly `health:read`, and the only scope advertised.
- Token prefixes: `svo_` access, `svr_` refresh, `svc_` authorization code. Store only SHA-256 hashes (reuse `hashToken` from `api/src/tokens/token.util.ts`).
- Lifetimes:
  - access token 3600 s
  - refresh token 30 days since last use, extended by rotation
  - authorization code 60 s
  - pending authorization request 600 s
  - grant: until revoked
- API env: `OAUTH_ISSUER` (e.g. `https://api.systemvitals.link`), `MCP_RESOURCE_URL` (e.g. `https://mcp.systemvitals.link/mcp`), `OAUTH_ALLOWED_CLIENT_HOSTS` (default `claude.ai,chatgpt.com`). OAuth endpoints return 404 when `MCP_RESOURCE_URL` is unset.
- MCP hosted env: `SYSTEMVITALS_API_URL`, `SYSTEMVITALS_MCP_ORIGIN`, `SYSTEMVITALS_OAUTH_ISSUER`, `SYSTEMVITALS_MCP_PORT` (default 8787), `SYSTEMVITALS_MCP_TRUST_PROXY`.
- Frontend env (build-time): `NEXT_PUBLIC_MCP_URL`. When unset, hide the Claude/ChatGPT card.
- Known client redirects: `https://claude.ai/api/mcp/auth_callback`, `https://chatgpt.com/connector_platform_oauth_redirect`. Claude Code uses loopback `http://localhost/callback` and `http://127.0.0.1/callback`, with any port.
- Never put secrets in logs, Sentry, analytics or URLs. The only exceptions are the OAuth `code` and `state` in the redirect, as OAuth requires.
- Frontend: shadcn/ui components, lucide icons, and no browser-native dialogs. Errors use the `errorMessage` + Dialog pattern.
- Commits: conventional (`feat:`, `fix:`, `docs:`, `test:`, `chore:`), one per task, with no AI attribution. Work on branch `feat/oauth-mcp-connector`.

## Review Focus

1. **Shared egress IPs.** Claude's and ChatGPT's backends call `/oauth/token` from a few IPs for all users. The global throttler allows 10/min per IP, which would lock everyone out. Task 6 pins per-route limits with a metadata test.
2. **Concurrent refresh.** A client can send the same refresh token twice within seconds, for example on a 401 and on proactive refresh. Revoking the grant on that benign race would sign the user out. Task 6 allows a 10-second reuse grace and tests both sides of it.
3. **`resource` variants.** Clients may send the origin (`https://mcp.systemvitals.link`) or add a trailing slash. All of these must be accepted and stored as the canonical `MCP_RESOURCE_URL`. Task 5 tests this.
4. **Google sign-in from the consent page.** The Google callback ignores `?next=`, so a user who signs in with Google would land on `/dashboard` and lose the request. Task 10 carries the return path through sessionStorage and tests it.
5. **Expired access token at `/mcp`.** It must produce HTTP **401** with `WWW-Authenticate`, not a 200 tool error, or Claude never refreshes. Task 9 tests this through the GraphQL `UNAUTHENTICATED` error shape, which Task 7 pins end to end.

---

### Task 1: OAuth tables

**Files:**
- Modify: `database/prisma/schema.prisma` (add models and enum; add `oauthGrants OAuthGrant[]` and `oauthAuthorizationRequests OAuthAuthorizationRequest[]` to `User`)
- Create: `database/prisma/migrations/<timestamp>_oauth_connector/migration.sql` (generated)
- Test: `database/test/oauth-connector.test.ts`

**Interfaces:**
- Produces Prisma models `OAuthGrant`, `OAuthAuthorizationRequest`, `OAuthToken`, enum `OAuthTokenKind { ACCESS REFRESH }`.

```prisma
model OAuthGrant {            // @@map("oauth_grants"), @@index([userId])
  id String @id @default(cuid())
  userId String; user User (onDelete: Cascade)
  clientId String; clientName String; clientHost String
  scope String; resource String
  createdAt DateTime @default(now()); lastUsedAt DateTime?; revokedAt DateTime?
  tokens OAuthToken[]
}
model OAuthAuthorizationRequest {   // @@map("oauth_authorization_requests"), @@index([expiresAt])
  id String @id                      // random base64url(32 bytes), generated in code
  bindingHash String
  clientId String; clientName String; clientHost String
  redirectUri String; state String; codeChallenge String
  scope String; resource String
  expiresAt DateTime
  userId String?; user User? (onDelete: Cascade)   // set on approval
  codeHash String? @unique; codeExpiresAt DateTime?
  decidedAt DateTime?                 // approved or denied
  exchangedAt DateTime?; grantId String?   // set when the code is redeemed
  createdAt DateTime @default(now())
}
model OAuthToken {            // @@map("oauth_tokens"), @@index([grantId])
  id String @id @default(cuid())
  grantId String; grant OAuthGrant (onDelete: Cascade)
  kind OAuthTokenKind
  tokenHash String @unique
  expiresAt DateTime
  rotatedAt DateTime?         // refresh tokens only
  replacedById String?        // refresh token issued by rotation
  createdAt DateTime @default(now())
}
```

Every field gets a snake_case `@map`.

- [ ] **Step 1: Write the failing test.** In `oauth-connector.test.ts`, follow the setup of `test/api-token-expiration.test.ts`:
  - `deleting a user cascades grants, tokens and requests`: count the rows before and after, and expect 0 after.
  - `token hashes are unique`: a second `oAuthToken.create` with the same `tokenHash` rejects with `P2002`.
- [ ] **Step 2: Run** `npm test -- oauth-connector`. Expected: FAIL, with `oAuthGrant` undefined on the client.
- [ ] **Step 3: Add the models.** Then run `npx prisma migrate dev --name oauth_connector` against a fully migrated local database and `npm run generate`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(database): add OAuth grant, request and token tables`.

---

### Task 2: OAuth principal and `health:read` allowlist

**Files:**
- Modify: `api/src/tokens/api-principal.ts`, `api/src/tokens/token-policy.ts`, `api/src/tokens/api-token.strategy.ts`, `api/src/tokens/tokens-core.module.ts`, `api/src/tokens/token.model.ts`, `api/src/tokens/tokens.resolver.ts` (`apiCredential`)
- Create: `api/src/oauth/oauth-config.ts`, `api/src/oauth/oauth-access-token.service.ts`, `api/src/oauth/oauth-core.module.ts`
- Test: `api/src/tokens/token-policy.spec.ts`, `api/src/oauth/oauth-access-token.service.spec.ts`, `api/src/tokens/api-token.strategy.spec.ts`

**Interfaces:**
- Produces:
  - `OAuthPrincipal = JwtUser & { authKind: 'oauth'; oauth: { grantId: string; scopes: readonly ['health:read'] } }`, added to the `ApiPrincipal` union.
  - `OAUTH_HEALTH_OPERATIONS` (exported from `token-policy.ts`), `OAUTH_SCOPE = 'health:read'`, `OAUTH_TTL` (`accessSeconds: 3600, refreshIdleSeconds: 2_592_000, codeSeconds: 60, requestSeconds: 600, refreshReuseGraceSeconds: 10`).
  - `interface OAuthSettings { issuer: string; resource: string; allowedClientHosts: readonly string[]; appUrl: string }` and `readOAuthSettings(cfg: ConfigService): OAuthSettings | null`, which returns null when `MCP_RESOURCE_URL` is unset.
  - `OAuthAccessTokenService.validate(token: string): Promise<OAuthPrincipal>`.
  - `CredentialMode` gains `'OAUTH'`.
  - `apiCredential` for OAuth returns `{ authKind: 'oauth', credentialMode: 'OAUTH', capabilities: ['health:read'], organizationId: null, organizationName: null, projectId: null, projectName: null }`.

- [ ] **Step 1: Write failing policy tests** in `token-policy.spec.ts` with an OAuth principal fixture:
  - `it.each(['apiCredential','accountDownChecks','healthOverview','checkEvidence'])('oauth may call %s')`: no throw.
  - `it.each(['check','checks','events','me','accountOverview','createCheck','createBillingCheckout','apiTokens'])('oauth is forbidden from %s')`: throws `ForbiddenException('OAuth credential cannot access this operation')`.
  - `requireCheckAccess(oauth, 'checks:write', p)` throws; `'checks:read'` passes.
  - An account PAT may call `healthOverview` and `checkEvidence`. A scoped token calling `healthOverview` throws `Account session required`.
- [ ] **Step 2: Write failing validation tests** in `oauth-access-token.service.spec.ts` with a mocked Prisma `oAuthToken.findUnique` including grant and user. `validate` throws `UnauthorizedException` for each of:
  - unknown hash
  - `kind: REFRESH`
  - expired
  - grant revoked
  - user suspended
  - `grant.resource !== settings.resource`

  It returns `{ userId, email, authKind: 'oauth', oauth: { grantId, scopes: ['health:read'] } }` otherwise. `grant.lastUsedAt` updates only when null or older than 5 minutes.

  In `api-token.strategy.spec.ts`, a `svo_` bearer is delegated to `OAuthAccessTokenService.validate`.
- [ ] **Step 3: Run** `npx jest src/tokens src/oauth`. Expected: FAIL.
- [ ] **Step 4: Implement.**
  - In `requireOperationAccess`, add an `OAUTH_HEALTH_OPERATIONS` set and an `authKind === 'oauth'` branch **before** the session early return.
  - Add `healthOverview` and `checkEvidence` to `ACCOUNT_TOKEN_OPERATIONS`, and `healthOverview` to `SESSION_ONLY_OPERATIONS`.
  - Export `OAuthCoreModule` (providers: `OAuthAccessTokenService`) and import it in `TokensCoreModule`.
  - Add `OAUTH_ISSUER`, `MCP_RESOURCE_URL` and `OAUTH_ALLOWED_CLIENT_HOSTS` as optional strings in `env.validation.ts`.
  - Run `npx tsc --noEmit`. Every place that narrows `authKind` to read `apiToken` must treat `'oauth'` explicitly; it is unreachable past the guard, so treat it like a token with no project binding.
- [ ] **Step 5: Run** `npm run lint && npx tsc --noEmit && npx jest src/tokens src/oauth`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(api): add OAuth principal and health:read operation allowlist`.

---

### Task 3: `healthOverview` and `checkEvidence` queries

**Files:**
- Create: `api/src/overview/models/health-overview.model.ts`, `api/src/checks/check-evidence.model.ts`, `api/src/checks/next-expected.ts`
- Modify: `api/src/overview/overview.service.ts`, `api/src/overview/overview.resolver.ts`, `api/src/checks/checks.service.ts`, `api/src/checks/checks.resolver.ts`, `api/src/schema.gql` (regenerated)
- Test: `api/src/overview/overview.service.spec.ts`, `api/src/checks/checks.service.spec.ts`, `api/src/tokens/oauth-schema-exposure.spec.ts`

**Interfaces:**
- Produces:
  - `HealthCheckRef { id: ID; name; slug; type; organization: OverviewOrganization }`
  - `HealthNeedsFixing { check: HealthCheckRef; state: BrokenState; since; downAt; reason: String? }`
  - `HealthCheckBrokenTime`: the `CheckBrokenTime` fields without `outages`, with `check: HealthCheckRef`
  - `HealthOverviewSummary`: the `OverviewSummary` fields, with `longestOutage: HealthCheckBrokenTime?`
  - `HealthOverview { rangeStart rangeEnd organizationCount checkCount summary buckets: [BrokenTimeBucket] byOrganization: [OrganizationBrokenTime] checks: [HealthCheckBrokenTime] needsFixing: [HealthNeedsFixing] }`
  - `OverviewService.healthOverview(userId: string, range: OverviewRangeKey, timeZone?: string, now?: Date): Promise<HealthOverview>`
  - Query `healthOverview(range: OverviewRange!, timeZone: String): HealthOverview!`
  - `CheckEvidenceModel { id type status lastEventAt nextExpectedAt intervalSeconds periodSeconds graceSeconds timeoutMs expectedStatus events: [CheckEvidenceEvent!]! }` and `CheckEvidenceEvent { timestamp status responseTimeMs statusCode }`
  - `ChecksService.evidence(userId: string, checkId: string): Promise<CheckEvidenceModel>`
  - Query `checkEvidence(id: ID!): CheckEvidenceModel!`
  - `nextExpectedAt(check: { schedule; tz; periodSeconds; lastEventAt }): Date | null`, moved out of the resolver

- [ ] **Step 1: Write failing tests.**
  - `healthOverview maps checks to HealthCheckRef only`: the result's `needsFixing[0].check` deep-equals `{ id, name, slug, type, organization }`, with no `target` key.
  - `healthOverview reason is HTTP code or null`:
    - a status code of 503 gives `'HTTP 503'`
    - a status code of null with error `'HTTP request failed: connect ECONNREFUSED 10.0.0.5'` gives `null`
  - `accountOverview still returns the raw error as reason`: a regression test for the frontend.
  - `evidence returns at most 20 events without error or sourceIp`; it throws `NotFoundException` for a check outside the user's memberships (reuse `findOne`).
  - `oauth-schema-exposure.spec.ts` parses `src/schema.gql` with `buildSchema`. For each operation in `OAUTH_HEALTH_OPERATIONS`, it walks the return type graph and expects no reachable type named `CheckModel`, `CheckEventModel` or `ProjectModel`, and no field named `target`, `pingSlug`, `pingKey`, `agentInstructions`, `description`, `error`, `sourceIp`, `method` or `email`.
- [ ] **Step 2: Run** `npx jest src/overview src/checks src/tokens/oauth-schema-exposure`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Give `downReasons(checkIds, { includeErrors: boolean })` an explicit flag: `accountOverview` passes `true`, and `healthOverview` passes `false`.
  - `healthOverview` shares the aggregation with `accountOverview` through one private builder, then maps to slim types.
  - The `checkEvidence` resolver returns a fully built plain object, with **no** `@ResolveField` on `CheckEvidenceModel`, so only the top-level name passes the guard.
  - The `checkEvidence` resolver calls `requireCheckAccess(principal, 'checks:read', check.projectId)`.
  - Regenerate `schema.gql` by booting the API once in development or by running any e2e test.
- [ ] **Step 4: Run** `npm run lint && npx tsc --noEmit && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): add slim healthOverview and checkEvidence queries`.

---

### Task 4: OAuth primitives, client metadata and AS metadata

**Files:**
- Create: `api/src/oauth/oauth-secrets.ts`, `api/src/oauth/client-metadata.ts`, `api/src/oauth/oauth-errors.ts`, `api/src/oauth/oauth.controller.ts`, `api/src/oauth/oauth.module.ts`
- Modify: `api/src/app.module.ts` (import `OAuthModule`), `api/src/main.ts` (`buildApp` registers `@fastify/formbody` and `@fastify/cookie`), `api/package.json`
- Test: `api/src/oauth/oauth-secrets.spec.ts`, `api/src/oauth/client-metadata.spec.ts`, `api/src/oauth/oauth.controller.spec.ts`

**Interfaces:**
- Produces:
  - `newOAuthSecret(kind: 'access' | 'refresh' | 'code' | 'binding'): { plaintext: string; hash: string }`. The binding secret has no prefix.
  - `newRequestId(): string`: 32 random bytes, base64url.
  - `verifyPkceS256(verifier: string, challenge: string): boolean`. The verifier must match `^[A-Za-z0-9._~-]{43,128}$`.
  - `interface OAuthClient { clientId: string; clientName: string; clientHost: string; redirectUris: readonly string[] }`.
  - `ClientMetadataResolver.resolve(clientId: string): Promise<OAuthClient>`, which throws `OAuthClientError`.
  - `isAllowedRedirect(client: OAuthClient, redirectUri: string): boolean`.
  - `class OAuthClientError extends Error`, and `class OAuthRedirectError { redirectUri; error: string; description?; state? }`.
  - `GET /.well-known/oauth-authorization-server`.

- [ ] **Step 1: Write failing tests.**
  - `verifyPkceS256` accepts the RFC 7636 Appendix B vector (`dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk` → `E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM`). It rejects short verifiers and a wrong challenge.
  - `client-metadata.spec.ts`, injecting fake `lookup` and `fetchDocument` functions. It rejects each of:
    - `http:` URLs, a non-443 port, a URL with credentials, a URL with a fragment
    - hosts not in `allowedClientHosts`
    - a lookup resolving to `127.0.0.1`, `10.0.0.1`, `169.254.169.254`, `::1` or `fd00::1`
    - a body over 5120 bytes
    - a document whose `client_id` differs from the URL
    - a document with an empty `redirect_uris`

    It accepts `https://chatgpt.com/oauth/client.json` with `client_name: "ChatGPT"`, returning `clientHost: 'chatgpt.com'`.
  - `isAllowedRedirect`: an exact match passes, and `http://localhost:53682/callback` passes when the document lists `http://localhost/callback`. `https://claude.ai/api/mcp/auth_callback/x` fails.
  - `oauth.controller.spec.ts`: the metadata deep-equals the spec's document, including `client_id_metadata_document_supported: true`, `token_endpoint_auth_methods_supported: ['none']`, `code_challenge_methods_supported: ['S256']`, `authorization_response_iss_parameter_supported: true` and `scopes_supported: ['health:read']`. It is 404 when the settings are null.
- [ ] **Step 2: Run** `npx jest src/oauth`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The fetcher uses `node:https` with a `lookup` option that rejects non-public addresses. Check them with `net.BlockList` covering loopback, RFC 1918, link-local, CGNAT, ULA and IPv4-mapped forms, so DNS rebinding cannot bypass the check.
  - Use a 5 s timeout and no redirects.
  - Cache in memory by `clientId`, honoring `Cache-Control: max-age`, capped at 24 h.
  - Add `@fastify/formbody` and `@fastify/cookie` (versions compatible with Fastify 5) and register both in `buildApp`.
- [ ] **Step 4: Run** `npm run lint && npx tsc --noEmit && npx jest src/oauth`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): add OAuth metadata, PKCE and safe client metadata fetching`.

---

### Task 5: Authorize endpoint and consent operations

**Files:**
- Create: `api/src/oauth/oauth-authorization.service.ts`, `api/src/oauth/oauth.resolver.ts`, `api/src/oauth/models/oauth.models.ts`
- Modify: `api/src/oauth/oauth.controller.ts`, `api/src/oauth/oauth.module.ts`, `api/src/app.module.ts` (add `OAuthModule` to the public GraphQL `include`)
- Test: `api/src/oauth/oauth-authorization.service.spec.ts`

**Interfaces:**
- Consumes: Task 4's resolver, secrets and errors, and `readOAuthSettings`.
- Produces:
  - `OAuthAuthorizationService.start(query: Record<string, string | undefined>): Promise<{ consentUrl: string; requestId: string; bindingSecret: string }>`, which throws `OAuthClientError` (render a page, no redirect) or `OAuthRedirectError`.
  - `.describe(userId, requestId, bindingSecret)`.
  - `.approve(userId, requestId, bindingSecret): Promise<string>`, the redirect URL.
  - `.deny(userId, requestId, bindingSecret): Promise<string>`.
  - Cookie `sv_oauth_<requestId>`, holding the binding secret: HttpOnly, `SameSite=Lax`, `Path=/`, `Max-Age=600`, and Secure unless the issuer is `http://localhost`.
  - GraphQL, all `@AccountSessionOnly()`, reading the cookie from `ctx.req.cookies`:
    - `oauthAuthorizationRequest(id: ID!): OAuthAuthorizationRequestModel!`, with fields `{ id clientName clientHost scope expiresAt }`
    - `approveOAuthAuthorization(id: ID!): OAuthRedirect!`
    - `denyOAuthAuthorization(id: ID!): OAuthRedirect!`
    - `OAuthRedirect { redirectUrl }`
  - Invalid, expired, decided, or cookie-mismatched requests all throw `BadRequestException('Authorization request expired')`.

- [ ] **Step 1: Write failing service tests.**
  - An invalid client, or a `redirect_uri` not in the document, gives `OAuthClientError`, never a redirect.
  - Each of these gives an `OAuthRedirectError` carrying `state`:
    - a missing `state`
    - `response_type` other than `code`
    - a missing `code_challenge` or `code_challenge_method !== 'S256'`
    - `scope=admin`, with `error: 'invalid_scope'`
    - `resource=https://evil.example/mcp`, with `error: 'invalid_target'`
  - `resource accepts origin, trailing slash and absent` (Review Focus 3): `https://mcp.systemvitals.link`, `https://mcp.systemvitals.link/mcp/`, and absent all store `https://mcp.systemvitals.link/mcp`.
  - A missing scope defaults to `health:read`.
  - `start` stores `bindingHash = hash(bindingSecret)` and `expiresAt = now + 600 s`, and returns `consentUrl = ${appUrl}/oauth/consent?request=${id}`.
  - `approve`:
    - Sets `userId`, `decidedAt`, `codeHash` and `codeExpiresAt = now + 60 s`.
    - Returns `redirectUri?code=svc_…&state=…&iss=<issuer>`, preserving any existing query on `redirectUri`.
    - A second `approve` throws `Authorization request expired`, and so does a wrong binding secret.
  - `deny` returns `redirectUri?error=access_denied&state=…&iss=…`.
  - Each `start` deletes at most 500 requests that expired more than one day ago.
- [ ] **Step 2: Run** `npx jest src/oauth/oauth-authorization`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `GET /oauth/authorize` calls `start`, sets the cookie and sends a 302 to `consentUrl`.
  - On `OAuthRedirectError`, it sends a 302 to the error redirect. On `OAuthClientError`, it returns a 400 plain HTML page, escaped, saying the app is not supported or the link is invalid.
  - Use `@Throttle({ default: { limit: 60, ttl: 60_000 } })` with `ThrottlerGuard`.
  - The decision is a conditional `updateMany` (`decidedAt: null, expiresAt > now`), so concurrent approvals cannot both win.
- [ ] **Step 4: Run** `npm run lint && npx tsc --noEmit && npx jest src/oauth`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): add OAuth authorize endpoint and browser-bound consent`.

---

### Task 6: Token, revoke and connected apps

**Files:**
- Create: `api/src/oauth/oauth-token.service.ts`, `api/src/oauth/connected-apps.service.ts`
- Modify: `api/src/oauth/oauth.controller.ts`, `api/src/oauth/oauth.resolver.ts`, `api/src/oauth/models/oauth.models.ts`
- Test: `api/src/oauth/oauth-token.service.spec.ts`, `api/src/oauth/connected-apps.service.spec.ts`, `api/src/oauth/oauth.controller.spec.ts`

**Interfaces:**
- Produces:
  - `OAuthTokenService.exchange(form: Record<string, string | undefined>): Promise<TokenResponse>`
  - `TokenResponse = { access_token; token_type: 'Bearer'; expires_in: 3600; refresh_token; scope: 'health:read' }`
  - `class OAuthTokenError { status: 400 | 401; error: 'invalid_request' | 'invalid_grant' | 'unsupported_grant_type' | 'invalid_client' }`
  - `OAuthTokenService.revoke(token: string): Promise<void>`
  - `ConnectedAppsService.list(userId): Promise<ConnectedAppModel[]>`, with `ConnectedAppModel { id clientName clientHost scope createdAt lastUsedAt }`
  - `ConnectedAppsService.revoke(userId, grantId): Promise<boolean>`
  - GraphQL `connectedApps` and `revokeConnectedApp(id: ID!): Boolean!`, both `@AccountSessionOnly()`

- [ ] **Step 1: Write failing tests.**
  - `authorization_code` succeeds once with a matching `code_verifier`, `client_id` and `redirect_uri`. It creates a grant (client snapshot, scope, resource) and an access + refresh pair, and sets `exchangedAt` and `grantId` on the request.
  - Each of these gives `invalid_grant`:
    - a wrong verifier
    - an expired code (61 s)
    - a mismatched `redirect_uri`
    - a mismatched `client_id`
    - a mismatched `resource`
  - `code reuse revokes the grant`: a second exchange gives `invalid_grant`, and the grant gets `revokedAt` set.
  - `refresh_token` rotation:
    - It returns a new pair. The old refresh token gets `rotatedAt` and `replacedById`.
    - The new refresh token's `expiresAt = now + 30 d`.
    - Expired tokens of the grant are deleted.
  - Refresh reuse (Review Focus 2):
    - `refresh reuse within 10 s is a benign race`: re-presenting the just-rotated token 5 s later returns a fresh pair, and the grant is not revoked.
    - `refresh reuse after 10 s revokes the grant`: at 11 s, the answer is `invalid_grant` and the grant is revoked.
  - A revoked or expired grant gives `invalid_grant`. An unknown `grant_type` gives `unsupported_grant_type`.
  - `revoke` revokes the grant behind an access or refresh token, and returns normally for unknown tokens.
  - `ConnectedAppsService.list` returns only non-revoked grants of that user, newest first. `revoke(userId, otherUsersGrant)` returns false and changes nothing.
  - Controller:
    - `POST /oauth/token` returns `Cache-Control: no-store` and the JSON error shape `{ error, error_description? }`.
    - `token route allows shared egress IPs` (Review Focus 1): `Reflect.getMetadata('THROTTLER:LIMITdefault', OAuthController.prototype.token) === 600`, and the same for `revoke`.
    - `/oauth/authorize`, `/oauth/token` and `/oauth/revoke` return 404 when `readOAuthSettings` returns null.
- [ ] **Step 2: Run** `npx jest src/oauth`. Expected: FAIL.
- [ ] **Step 3: Implement.** Redeem codes and rotate tokens in one `$transaction`, using conditional `updateMany` claims (`exchangedAt: null`, `rotatedAt: null`) so concurrent redemptions cannot both succeed.
- [ ] **Step 4: Run** `npm run lint && npx tsc --noEmit && npx jest src/oauth`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): add OAuth token rotation, revocation and connected apps`.

---

### Task 7: API end-to-end flow

**Files:**
- Create: `api/test/oauth-connector.e2e-spec.ts`
- Modify: `api/test/setup-env.ts` (set `OAUTH_ISSUER=http://localhost:8888`, `MCP_RESOURCE_URL=http://localhost:8787/mcp`, `OAUTH_ALLOWED_CLIENT_HOSTS=claude.ai,chatgpt.com`)

**Interfaces:**
- Consumes: everything from Tasks 2–6. Override `ClientMetadataResolver` with a stub returning Claude's client (`redirectUris: ['https://claude.ai/api/mcp/auth_callback']`) through `Test.createTestingModule().overrideProvider`, or through a `buildApp` hook if the existing e2e files use one.

- [ ] **Step 1: Write the e2e test** `full OAuth flow`, using the `signup`/`gql` helpers from `account-overview.e2e-spec.ts`:
  1. Authorize: expect a 302 and a `set-cookie` header named `sv_oauth_<id>`.
  2. Query `oauthAuthorizationRequest` with the session JWT and the cookie.
  3. Approve, then parse `code`, `state` and `iss` from `redirectUrl`.
  4. Post to `/oauth/token` as form-encoded, and expect a `svo_` access token and a `svr_` refresh token.
  5. Call `accountDownChecks`, `healthOverview(range: WEEK)` and `checkEvidence` with the access token, and expect no errors.

  Then check the restrictions, refresh and revocation:
  - `query { check(id) { target } }` and `accountOverview` return `OAuth credential cannot access this operation`.
  - `apiCredential.credentialMode` is `OAUTH`.
  - Refresh works.
  - After `revokeConnectedApp`, the next `accountDownChecks` call fails with `extensions.code === 'UNAUTHENTICATED'`. This pins the contract Task 9 relies on.
  - `approval without the binding cookie fails`.
  - `impersonated session cannot approve`, using `admin-impersonate.e2e-spec.ts` to get an impersonation token.
  - `leaving an organization drops it from healthOverview`.
- [ ] **Step 2: Run** `npm run test:e2e -- oauth-connector`. Expected: PASS. If it fails, fix the owning task's code. Do not change the assertions.
- [ ] **Step 3: Run** the full API validation: `npm run lint && npx tsc --noEmit && npm test && npm run test:e2e`. Expected: PASS.
- [ ] **Step 4: Check admin schema isolation.** Run `git diff --exit-code api/src/admin-schema.gql`. Expected: no new OAuth, health or evidence types. If any appear, add them to `PUBLIC_ONLY_SCHEMA_TYPES` in `app.module.ts` and rerun `token-schema-isolation.e2e-spec.ts`.
- [ ] **Step 5: Commit** `test(api): cover the OAuth connector flow end to end`.

---

### Task 8: MCP tool titles, `get_health_overview` and OAUTH mode

**Files:**
- Modify: `integrations/mcp/src/tools.ts` (`ToolDef` gains `title: string`; titles on all tools), `integrations/mcp/src/account-tools.ts`, `integrations/mcp/src/credential.ts`, `integrations/mcp/src/server.ts`
- Test: `integrations/mcp/test/server.test.ts`, `integrations/mcp/test/account-tools.test.ts`, `integrations/mcp/test/credential.test.ts`

**Interfaces:**
- Produces:
  - `ToolDef.title: string`
  - `OAUTH_TOOL_NAMES = ['list_down_checks', 'get_check_evidence', 'get_health_overview'] as const`, exported from `account-tools.ts`
  - `Credential.authKind` adds `'oauth'`, and `credentialMode` adds `'OAUTH'`
  - `toolsForCredential` with OAUTH returns exactly those three. It throws `Invalid OAuth credential metadata.` unless `capabilities` deep-equals `['health:read']` and both workspace IDs are null.
  - `get_health_overview`: input `{ range: z.enum(['DAY','WEEK','MONTH','QUARTER']).default('WEEK'), timeZone: z.string().max(64).optional() }`, querying `healthOverview`.
  - `get_check_evidence` now queries `checkEvidence(id)`. The output shape keeps the same fields.

- [ ] **Step 1: Write failing tests.**
  - `every tool in every credential mode has a title and annotations`. Build the server for the SESSION, ACCOUNT, PROJECT_SCOPED and OAUTH fixtures and list the tools through an in-memory client. Each tool has a non-empty `title`, and its annotations include `readOnlyHint`, `destructiveHint` and `openWorldHint: false`.
  - The OAUTH fixture lists exactly `OAUTH_TOOL_NAMES`, and all three have `readOnlyHint: true` and `destructiveHint: false`.
  - `get_health_overview defaults range to WEEK` and sends `timeZone` when given.
  - `get_check_evidence queries checkEvidence`.
  - The ACCOUNT fixture includes `get_health_overview`.
- [ ] **Step 2: Run** `npx vitest run`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `server.ts` passes `title: def.title` and `annotations: { title, readOnlyHint, destructiveHint: !readOnly, openWorldHint: false }`.
  - Titles are short imperative phrases, for example "List current outages", "Get check evidence", "Get health overview", "Create HTTP or TCP check".
  - Update `SERVER_INSTRUCTIONS` to mention `get_health_overview` for uptime and outage history.
- [ ] **Step 4: Run** `npx tsc --noEmit && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(mcp): add tool titles, health overview tool and OAuth tool set`.

---

### Task 9: Hosted MCP service

**Files:**
- Create: `integrations/mcp/src/hosted.ts`, `integrations/mcp/src/rate-limit.ts`, `integrations/mcp/cli/hosted.ts`, `integrations/mcp/test/hosted.test.ts`
- Modify: `integrations/mcp/src/gql.ts`, `integrations/mcp/package.json` (bin `systemvitals-mcp-hosted` → `./dist/cli/hosted.js`, script `start:hosted`), `integrations/mcp/scripts/pack-smoke.mjs`

**Interfaces:**
- Consumes: `buildServer(gql, allowed)`, `OAUTH_TOOL_NAMES`, `makeGql`.
- Produces:
  - `class CredentialRejectedError extends Error`, thrown by `makeGql` for HTTP 401 or a first GraphQL error with `extensions.code === 'UNAUTHENTICATED'`. It keeps the normalized friendly message.
  - `interface HostedOptions { apiUrl: string; origin: string; issuer: string; trustProxy?: boolean; makeGql?: (token: string) => Gql; now?: () => number }`
  - `createHostedMcpServer(options: HostedOptions): http.Server`
  - `class FixedWindowLimiter { constructor(limit: number, windowMs: number, now?: () => number); take(key: string): boolean }`

- [ ] **Step 1: Write failing tests** in `hosted.test.ts`, following `http.test.ts`'s listen helper.
  - Both `GET /.well-known/oauth-protected-resource` and `/mcp` return `{ resource: origin + '/mcp', authorization_servers: [issuer], scopes_supported: ['health:read'], bearer_methods_supported: ['header'], resource_name: 'SystemVitals' }`.
  - `GET /health` returns 200.
  - `POST /mcp` returns **401** with `WWW-Authenticate` equal to `Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/mcp", scope="health:read"` when:
    - the header is missing
    - the token is `svt_…` or a JWT-shaped token
    - `makeGql` rejects discovery with `CredentialRejectedError` (`expired access token yields 401`, Review Focus 5)
    - discovery reports `credentialMode: 'ACCOUNT'`

    It returns 403 when discovery fails with a forbidden error.
  - A wrong Host or a foreign Origin returns 403. A non-POST to `/mcp` returns 405. A wrong content type returns 415, a bad JSON body 400, and a body over 256 KiB 413.
  - A valid `svo_` token with OAUTH discovery lists exactly the three tools through `StreamableHTTPClientTransport`, and calls `list_down_checks` successfully.
  - `rate limits per token`: request 121 within a minute returns 429, and another token is unaffected. Then test the per-IP limit of 600, using the rightmost `x-forwarded-for` entry when `trustProxy` is set.
  - `gql.test`: `makeGql` maps `{ errors: [{ message: 'Credential revoked', extensions: { code: 'UNAUTHENTICATED' } }] }` to a `CredentialRejectedError`.
- [ ] **Step 2: Run** `npx vitest run test/hosted.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Reuse the bridge's request checks. Factor shared helpers out of `http.ts` if that avoids duplication, but leave bridge behavior unchanged.
  - Never log headers or bodies.
  - `cli/hosted.ts` validates its env. It throws `Set SYSTEMVITALS_API_URL, SYSTEMVITALS_MCP_ORIGIN and SYSTEMVITALS_OAUTH_ISSUER.` when any is missing, and listens on `0.0.0.0`.
  - Add the bin and that message to `pack-smoke.mjs`.
- [ ] **Step 4: Run** `npx tsc --noEmit && npm test`. Expected: PASS, including `test:pack`.
- [ ] **Step 5: Commit** `feat(mcp): add hosted OAuth-only MCP endpoint`.

---

### Task 10: Consent page and Google sign-in return path

**Files:**
- Create: `frontend/app/oauth/consent/page.tsx`, `frontend/app/oauth/consent/page.test.tsx`, `frontend/lib/post-login.ts`, `frontend/lib/post-login.test.ts`
- Modify: `frontend/lib/queries.ts`, `frontend/app/(auth)/login/page.tsx` (remember `next` before starting Google sign-in), `frontend/app/auth/callback/page.tsx`, `frontend/app/auth/callback/page.test.tsx`

**Interfaces:**
- Consumes: Task 5's GraphQL operations.
- Produces:
  - `OAUTH_AUTHORIZATION_REQUEST`, `APPROVE_OAUTH_AUTHORIZATION`, `DENY_OAUTH_AUTHORIZATION` in `queries.ts`. All three run with `context: { fetchOptions: { credentials: 'include' } }`.
  - `rememberPostLoginPath(path: string): void` and `takePostLoginPath(): string | null`. They use sessionStorage key `sv_post_login_next`, are validated by `safeNext`, and are cleared on take.

- [ ] **Step 1: Write failing tests.**
  - Consent:
    - Shows "Claude (claude.ai)", the read-only description and "Cannot see check URLs, secrets or runbooks, and cannot change anything".
    - Approve calls the mutation with credentials included and then `window.location.assign(redirectUrl)`.
    - Deny assigns the deny URL.
    - A logged-out user is sent to `/login?next=%2Foauth%2Fconsent%3Frequest%3D<id>`.
    - An `Authorization request expired` error shows "This sign-in link has expired. Start again from Claude or ChatGPT." with no Approve button.
  - `google sign-in returns to consent` (Review Focus 4): the callback page, with `takePostLoginPath()` returning `/oauth/consent?request=abc`, calls `router.replace` with that path. It uses `/dashboard` when the path is null.
  - `takePostLoginPath` rejects `//evil.com`.
- [ ] **Step 2: Run** `npx vitest run app/oauth lib/post-login app/auth`. Expected: FAIL.
- [ ] **Step 3: Implement.** This is a client page with `useSearchParams` inside `Suspense`, using shadcn `Card` and `Button`. Navigate with `window.location.assign`, because the redirect target is another origin.
- [ ] **Step 4: Run** `npm run lint && npx tsc --noEmit && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(frontend): add OAuth consent page`.

---

### Task 11: Connected apps and the Claude/ChatGPT connector card

**Files:**
- Create: `frontend/components/app/connected-apps.tsx`, `frontend/components/app/connected-apps.test.tsx`
- Modify: `frontend/app/(app)/account/page.tsx` (add `<ConnectedAppsSection />` with `id="connected-apps"`), `frontend/app/(app)/agents/page.tsx` (add a "Claude and ChatGPT" card above the CLI clients in `Connections`), `frontend/app/(app)/agents/page.test.tsx`, `frontend/lib/queries.ts`

**Interfaces:**
- Consumes: Task 6's `connectedApps` and `revokeConnectedApp`.
- Produces: `CONNECTED_APPS`, `REVOKE_CONNECTED_APP` and `ConnectedAppsSection()`.

- [ ] **Step 1: Write failing tests.**
  - The list shows client name, host, "Approved" date and "Last used" (or "Never").
  - Revoke opens a shadcn Dialog. Confirming calls the mutation and refetches. A failure shows the error dialog.
  - An empty state shows "No apps connected".
  - Agents card:
    - With `NEXT_PUBLIC_MCP_URL` set, it shows the URL with a copy button.
    - Claude steps: "Settings → Connectors → Add custom connector".
    - ChatGPT steps: "Settings → Apps → Create, with OAuth authentication", plus a note that availability depends on the ChatGPT plan and workspace settings.
    - With the variable unset, the card is not rendered.
- [ ] **Step 2: Run** `npx vitest run components/app/connected-apps app/(app)/agents`. Expected: FAIL.
- [ ] **Step 3: Implement** with the existing `CopyField` and `Card` components, and lucide icons.
- [ ] **Step 4: Run** `npm run lint && npx tsc --noEmit && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(frontend): manage connected apps and show the hosted connector`.

---

### Task 12: Packaging, deployment contract and docs

**Files:**
- Create: `integrations/mcp/Dockerfile` (repository-root context)
- Modify:
  - `docker-compose.prod.yml` (service `mcp` under `profiles: ["mcp"]`; frontend build arg `NEXT_PUBLIC_MCP_URL`)
  - `frontend/Dockerfile` (`ARG`/`ENV NEXT_PUBLIC_MCP_URL`)
  - `api/.env.example`, `frontend/.env.example`
  - `docs/DEPLOYMENT.md`, `docs/ARCHITECTURE.md`, root `AGENTS.md`, `integrations/mcp/README.md`
  - `frontend/app/(marketing)/privacy/page.tsx` and `frontend/app/(marketing)/legal-pages.test.tsx`

Steps:

- [ ] **Step 1: Write the Dockerfile.**
  - Builder: `node:22.23.4-slim`, `npm --prefix integrations/mcp ci`, build, `prune --omit=dev`.
  - Runtime: the same image, non-root `appuser`, `NODE_ENV=production`, `EXPOSE 8787`.
  - `HEALTHCHECK` with `node -e "fetch('http://127.0.0.1:8787/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"`.
  - `CMD ["node","integrations/mcp/dist/cli/hosted.js"]`.
- [ ] **Step 2: Verify the build.**
  - Run `docker build -f integrations/mcp/Dockerfile -t systemvitals-mcp .`. Expected: success.
  - Run it with the three env vars, then check `curl -s localhost:8787/.well-known/oauth-protected-resource`. Expected: the metadata JSON.
- [ ] **Step 3: Update the docs.**
  - `DEPLOYMENT.md`:
    - the new application row (context, readiness `/health`, domain)
    - the env vars
    - the release order: API, then MCP, then frontend
    - the same-site requirement for frontend and API
    - that OAuth stays inert while `MCP_RESOURCE_URL` is unset
  - `ARCHITECTURE.md`: the flow diagram from the spec.
  - Root `AGENTS.md`: one paragraph on OAuth connector access. It covers:
    - the `health:read` allowlist
    - slim types only, never `CheckModel`
    - CIMD with a host allowlist
    - browser-bound consent
    - sessions only for consent and connected apps
    - the hosted endpoint accepting only `svo_` tokens
  - MCP `README.md`: a "Claude and ChatGPT" section before "Local clients".
  - Privacy page: one sentence saying that apps connected through OAuth receive only the health data the user approves, and that the user can revoke them under Account. Assert the sentence in `legal-pages.test.tsx`.
- [ ] **Step 4: Run** the frontend's `npm test` and `docker compose -f docker-compose.prod.yml --profile mcp config -q`. Expected: PASS and no output.
- [ ] **Step 5: Commit** `chore: package the hosted MCP service and document the OAuth connector`.

---

### Task 13: Staging acceptance and production rollout (ops, needs the user's go-ahead)

These steps change shared infrastructure. Confirm each with the user before running it.

- [ ] **Step 1: Push the branch and open a PR.** CI must pass. Merging to `main` auto-deploys the API, frontend and worker.
- [ ] **Step 2: Create a Dokploy application `mcp` for staging, then production.**
  - Settings: `integrations/mcp/Dockerfile`, repository-root context, auto-deploy from `main`, one replica, start-first, health check `/health`.
  - Domains: `mcp-staging.systemvitals.link` and `mcp.systemvitals.link`, through DNS records.
  - Env: `SYSTEMVITALS_API_URL`, `SYSTEMVITALS_MCP_ORIGIN`, `SYSTEMVITALS_OAUTH_ISSUER`, and `SYSTEMVITALS_MCP_TRUST_PROXY=true`.
- [ ] **Step 3: Set the API and frontend env.** API: `OAUTH_ISSUER`, `MCP_RESOURCE_URL`, `OAUTH_ALLOWED_CLIENT_HOSTS`. Frontend: build arg `NEXT_PUBLIC_MCP_URL`. Redeploy in the order API, MCP, frontend.
- [ ] **Step 4: Run the manual acceptance on staging, then production.**
  1. Add the connector in claude.ai and in ChatGPT.
  2. Sign in and approve.
  3. Ask "what's down right now?" and "how was uptime this week?".
  4. Revoke under Account → Connected apps.
  5. Confirm the next question asks to reconnect.
  6. Repeat with Google sign-in from a logged-out browser.

  Expected: each step behaves as described. Record the results in the PR.
