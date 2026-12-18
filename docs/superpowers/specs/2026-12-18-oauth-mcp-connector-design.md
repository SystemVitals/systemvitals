# OAuth MCP Connector Design

**Date:** 2026-12-18
**Status:** Approved

## Summary

Let any SystemVitals user check their system health from Claude (claude.ai,
Desktop, mobile) and ChatGPT. They paste one URL into the assistant's custom
connector dialog, sign in with their normal SystemVitals login, approve
read-only access, and ask things like "is anything down right now?" or "how
was uptime this week?".

This needs two new pieces:

1. **An OAuth 2.1 authorization server in the API.** It issues read-only
   access tokens after the user approves a consent screen in the frontend.
2. **A hosted, multi-user MCP endpoint** at `https://mcp.systemvitals.link/mcp`.
   It is a new deployment mode of the existing `integrations/mcp` package and
   accepts only those OAuth tokens.

A public directory listing (the Claude connectors directory or the ChatGPT
plugin directory) is **not** part of this work. The design keeps listing
possible later without rework.

## Why

The user wants to query their system health directly from ChatGPT or Claude.
Today that only works from coding agents (Codex, Claude Code, Gemini CLI)
through the stdio server and an account PAT. The consumer apps cannot launch
a local process, so they need a remote server. They also cannot send our
bridge's fixed bearer key:

- ChatGPT custom connectors support only OAuth or no authentication.
- Claude supports fixed request headers only as a limited beta. Its general
  path is OAuth.

The user picked building OAuth into the API over a single-user bridge
because SystemVitals is a product. Every customer should get the same
connector, and a directory listing later becomes mostly paperwork.

## Goals

- Any SystemVitals user can add the connector in Claude or ChatGPT with one
  URL, sign in, and see current outages, evidence for a failing check, and
  uptime and outage history across all organizations they belong to.
- Access is read-only and limited to health data. A leaked token cannot read
  check targets, ping secrets, runbooks or descriptions, and cannot change
  anything.
- The user sees which app is asking for access, by its real web host, before
  approving.
- The user can see and revoke connected apps under Account. Revocation takes
  effect on the next request.
- Leaving an organization removes its data from the connector at once. This
  follows `accountOverview`, which re-reads memberships on each request.
- Existing stdio, private HTTP bridge, PAT and session flows keep working
  unchanged.

## Non-goals

- Submitting to the Claude connectors directory or the ChatGPT plugin
  directory. That is a later task: listing assets, reviewer account, demo
  video, OpenAI identity and domain verification.
- Write or management tools over OAuth: creating, pausing or editing checks,
  channels, members, billing.
- Dynamic Client Registration (RFC 7591), pre-registered client secrets,
  OpenID Connect (`openid` scope, UserInfo), and the client credentials
  grant.
- ChatGPT Apps SDK UI widgets. The connector returns text and JSON only.
- Accepting PATs or session JWTs at the hosted endpoint. PAT users keep the
  stdio server and the private bridge.

## Anti-goals

These would make it a failure even if it technically works:

- An OAuth token that can read check secrets (targets, ping slugs or keys,
  runbooks, descriptions, raw errors, source IPs), even when calling
  `/graphql` directly instead of through the MCP server.
- A third-party site getting access by pretending to be Claude or ChatGPT,
  with a consent screen that does not show the real client host.
- Long-lived bearer secrets in URLs, logs or Sentry events.
- Changing what existing PATs, scoped tokens or sessions can do.

## Constraints

- **Project stack, not the global default.** The API is NestJS 11 on
  **Fastify**, compiled as CommonJS, tested with Jest. Prisma lives in the
  separate `database/` package, and IDs are `cuid()`. `integrations/mcp` is
  ESM and uses Vitest and `@modelcontextprotocol/sdk` ^1.32. Follow each
  project's existing conventions.
- **REST only for auth.** The OAuth endpoints are auth endpoints, so REST
  controllers are allowed. The consent approval itself is a GraphQL
  mutation, like other data operations.
- **Frontend sessions live in localStorage**, not cookies. The API cannot see
  the browser session during `/oauth/authorize`, so consent happens on a
  frontend page that calls the API with the user's JWT.
- **The OAuth flow adds one short-lived cookie**, the authorization-request
  binding described below. It is not a login session. It works only when
  the frontend and the API are the same site, meaning they share a
  registrable domain such as `systemvitals.link` and `api.systemvitals.link`.
  Production, staging and localhost dev meet this. `DEPLOYMENT.md` must
  state it for self-hosters.
- **Client requirements** (from Claude and OpenAI docs, December 2026):
  - Authorization code with PKCE **S256** only. Advertise it in
    `code_challenge_methods_supported`.
  - Protected Resource Metadata (RFC 9728), discoverable through
    `WWW-Authenticate: Bearer resource_metadata="…"` on a 401 and at
    `/.well-known/oauth-protected-resource[/mcp]`. Its `resource` must
    equal the MCP URL exactly. Only the first `authorization_servers` entry
    is used by Claude.
  - Authorization server metadata (RFC 8414) at
    `/.well-known/oauth-authorization-server`.
  - **Client ID Metadata Documents (CIMD)** are preferred by both clients.
    Claude uses CIMD only if the metadata has
    `client_id_metadata_document_supported: true` **and** `"none"` in
    `token_endpoint_auth_methods_supported`. Otherwise it falls back to DCR,
    which we do not offer.
  - The token endpoint accepts `application/x-www-form-urlencoded`. Claude
    allows 10 s for discovery and token calls, and 30 s for refresh.
  - ChatGPT sends RFC 8707 `resource=` on both authorize and token requests.
    It uses the stable redirect `https://chatgpt.com/connector_platform_oauth_redirect`
    only when the server returns `iss` per RFC 9207. ChatGPT's CIMD
    client_id is `https://chatgpt.com/oauth/client.json`, or a per-connector
    `https://chatgpt.com/oauth/{callback_id}/client.json`.
  - Claude's redirect is `https://claude.ai/api/mcp/auth_callback`.
  - Refresh tokens: rotate them for public clients, and answer a dead one
    with `invalid_grant`. Claude refreshes on a 401 and up to five minutes
    before expiry.
  - Every tool has a `title` and correct `readOnlyHint` and
    `destructiveHint`. The directories also check `openWorldHint`.
- **Docker contexts.** New images build from the repository root, like the
  API and worker.
- **Security rules from AGENTS.md.** Secrets never go in URLs, logs or
  analytics. Token secrets bypass Apollo caching. Sentry scrubbing stays in
  place.

## Approaches considered

1. **OAuth in the SystemVitals API with a hosted multi-user MCP endpoint**
   (chosen). Works for every user in both apps and is the prerequisite for a
   directory listing. Most work: authorization server, consent page,
   connected-apps UI, new deployment.
2. **Minimal single-user OAuth inside the private bridge.** The user unlocks
   it by typing the bridge key on a tiny approval page. Fast, and needs no
   API or frontend changes, but it serves one account per instance and
   cannot be reused for customers or a listing.
3. **The existing bridge with Claude's request-header auth.** No code, but
   it works only in Claude, only if the organization has the beta, and never
   in ChatGPT.

The user picked approach 1.

## Design

### Architecture

```
Claude / ChatGPT ──OAuth──▶ api.systemvitals.link   (authorization server)
        │                    /.well-known/oauth-authorization-server
        │                    GET  /oauth/authorize  ─▶ systemvitals.link/oauth/consent
        │                    POST /oauth/token
        │                    POST /oauth/revoke
        │
        └──MCP (Bearer)──▶ mcp.systemvitals.link     (resource server, new service)
                             /.well-known/oauth-protected-resource[/mcp]
                             POST /mcp ──GraphQL + same Bearer──▶ api /graphql
```

**Decision (my call): the hosted MCP endpoint is a separate service on its
own subdomain, `mcp.systemvitals.link`.**

- It reuses `integrations/mcp` as is: tool definitions, `buildServer`, the
  Streamable HTTP transport, and the GraphQL client.
- Mounting MCP inside the CommonJS, Jest and Fastify API would mean importing
  an ESM package and re-hosting the transport.
- A subdomain also keeps the MCP origin stable, which OpenAI requires for
  listing, and keeps the well-known documents simple.

Earlier in the conversation I said `api.systemvitals.link/mcp`. This
replaces it.

The MCP service forwards the user's OAuth access token to the API's
`/graphql`. That is acceptable here because the API is both the issuer and
the enforcer. The token's audience is the MCP resource URL, and the API
accepts it only for a fixed read-only operation list (see below). This is
one first-party trust domain, not the third-party "token passthrough" the
MCP spec warns about.

### Scope and what the token can do

- One scope: **`health:read`**. It is listed in `scopes_supported` and is the
  default when the client sends none. Unknown scopes are rejected with
  `invalid_scope`. Do not advertise `offline_access`, because refresh tokens
  are always issued.
- A new token capability `health:read` and principal kind for OAuth tokens.
  `requireOperationAccess` gets an explicit allowlist for it, with nothing
  else:
  - `apiCredential`: discovery. It reports a new `credentialMode: OAUTH`.
  - `accountDownChecks`. Its `DownCheck` type is already a compact
    snapshot without secrets.
  - `healthOverview`: new, see below.
  - `checkEvidence`: new, see below.
- **`accountOverview` is not on the list.** Its `BrokenCheck.check` and
  `CheckBrokenTime.check` are the full `CheckModel`: `target`, `pingSlug`,
  `description`, `agentInstructions` and `method`. `BrokenCheck.reason`
  falls back to the raw event `error`. The guard checks only the top-level
  field name, so allowlisting `accountOverview` would leak all of that. The
  frontend reads `check.description` and `reason`, so `accountOverview`
  itself stays unchanged.
- **New `healthOverview(range, timeZone)` query** (my call, rather than
  field-level masking). Field masking would be a denylist that new
  `CheckModel` fields could slip past. A separate slim type is an allowlist
  by construction.
  - It reuses `OverviewService` and returns the same summary, buckets,
    per-organization breakdown, per-check broken time and "needs fixing"
    list.
  - Each check is a slim `HealthCheckRef { id name slug type organization
    { id name slug } }`.
  - `reason` is only `HTTP nnn` when the latest DOWN event has a status
    code, and otherwise null. It is never the raw error.
  - It follows `accountOverview`'s access rules: sessions, account PATs and
    OAuth tokens may call it; scoped and legacy tokens get
    `Account session required`.
- **New `checkEvidence(id)` query.** It returns only safe fields: id, type,
  status, lastEventAt, nextExpectedAt, interval, period, grace, timeout,
  expectedStatus, and up to 20 events with timestamp, status,
  responseTimeMs and statusCode. It applies the same membership check as
  `check`.
  - `get_check_evidence` switches to this query for every credential mode,
    so the tool's output is unchanged.
  - Add `checkEvidence` to the account-PAT allowlist too.
  - With `healthOverview` and `checkEvidence`, no allowlisted operation can
    return a full `CheckModel`. An OAuth token can never reach
    `check { target pingSlug agentInstructions … }` or raw errors, even
    through raw `/graphql`. A test enforces this by walking each
    allowlisted operation's return type and failing if it reaches
    `CheckModel` or any raw error field.
- OAuth access is account-wide across current memberships, re-read on every
  request, exactly like `accountOverview`. Responses never include creator
  identity data, emails, ping keys or other users.

### MCP tools exposed to OAuth credentials

| Tool | Backed by | Notes |
| --- | --- | --- |
| `list_down_checks` | `accountDownChecks` | existing |
| `get_check_evidence` | `checkEvidence` | existing tool, new query |
| `get_health_overview` | `healthOverview(range, timeZone)` | **new**: uptime %, outage count, broken time, longest and median outage, ongoing count, per-organization breakdown, "needs fixing" list, for 24h, 7d, 30d or 90d |

Plus the existing `triage_outages` prompt.

- All three tools: `readOnlyHint: true`, `destructiveHint: false`,
  `openWorldHint: false`, and a human `title` ("List current outages",
  "Get check evidence", "Get health overview").
- **Add `title` and `openWorldHint` to every existing tool** in
  `server.ts`. The current regex-based `readOnly` guess stays correct for
  existing names. This is cheap and removes a listing blocker.
- `get_health_overview` should also be registered for account PATs, so
  stdio users get it too.
- The server `instructions` stay as they are, with the new tool added to the
  first sentence.

### Authorization server (API)

New `oauth` module in `api/src/oauth/` (controller, service, CIMD fetcher,
models, specs). Configuration through validated env:

- `OAUTH_ISSUER`, for example `https://api.systemvitals.link`
- `MCP_RESOURCE_URL`, for example `https://mcp.systemvitals.link/mcp`
- `OAUTH_ALLOWED_CLIENT_HOSTS`, default `claude.ai,chatgpt.com` (see
  [Client trust](#client-trust))
- the frontend consent URL, derived from the existing `APP_URL`

When `MCP_RESOURCE_URL` is unset, the OAuth endpoints return 404. That
keeps self-hosted installs without the MCP service unaffected.

**Metadata** at `GET /.well-known/oauth-authorization-server`:

- `issuer`, `authorization_endpoint`, `token_endpoint`,
  `revocation_endpoint`
- `response_types_supported: ["code"]`
- `grant_types_supported: ["authorization_code","refresh_token"]`
- `code_challenge_methods_supported: ["S256"]`
- `token_endpoint_auth_methods_supported: ["none"]`
- `client_id_metadata_document_supported: true`
- `authorization_response_iss_parameter_supported: true`
- `scopes_supported: ["health:read"]`

**`GET /oauth/authorize`**

1. Resolve `client_id` as a CIMD URL (see [Client trust](#client-trust)).
   If the client or `redirect_uri` is invalid, render a plain error and
   **never redirect**.
2. Require all of:
   - `redirect_uri` exactly in the document's `redirect_uris`
   - `response_type=code`
   - `code_challenge` with `code_challenge_method=S256`
   - `state` (passed through)
   - `resource` equal to `MCP_RESOURCE_URL`, or absent, in which case it
     defaults to that URL
   - a supported scope
   Later errors redirect to `redirect_uri` with `error`, `state` and `iss`.
3. Store a pending authorization request with a 10-minute TTL, then 302 to
   `{APP_URL}/oauth/consent?request=<opaque id>`. The id is random and
   single-use.
4. **Bind the request to this browser (my call).** The same response sets
   a cookie holding a random binding secret, and only its hash is stored on
   the request. The cookie is:
   - HttpOnly
   - Secure, except on localhost
   - `SameSite=Lax`
   - host-only on the API host, with `Path=/` and a 10-minute Max-Age

   Without this, an attacker could start a real flow from their own
   ChatGPT or Claude connector and send the victim the consent link. The
   victim would see a genuine "ChatGPT (chatgpt.com)" screen and approve
   it. Whether the code then reaches the attacker depends on how each
   client checks `state`, which we cannot verify.

   Approving needs both the user's session **and** the cookie from the
   browser that opened `/oauth/authorize`.

**Consent (frontend + GraphQL)**

- New page `frontend/app/oauth/consent/page.tsx`. If the user is not logged
  in, it sends them to `/login?next=…`; `safeNext` must allow this path.
  It loads the request through a session-only query
  `oauthAuthorizationRequest(id)`, which returns client name, client host,
  scope description and expiry.
- The query and both mutations go with `credentials: 'include'`, so the
  binding cookie reaches the API. The existing CORS setup already allows
  credentials from `APP_URL`. Use a dedicated fetch or Apollo context for
  these three operations only; other operations keep their current
  behavior.
- If the cookie is missing or does not match, the API returns the same
  error as an expired request. The page shows "start again from Claude or
  ChatGPT", and the request is never approved.
- It shows:
  - the client's display name **and** its real host from the client_id
    URL, for example "Claude (claude.ai)"
  - "Read check status, outage evidence and uptime across all
    organizations you belong to"
  - "Cannot see check URLs, secrets or runbooks, and cannot change
    anything"
  - Approve and Deny buttons, using shadcn components and no browser-native
    dialogs
- **Approve** calls the `approveOAuthAuthorization(id)` mutation:
  - Session only; impersonated sessions are rejected, like PAT issuance.
  - It binds the request to the user, mints a single-use authorization code
    (60-second TTL, stored hashed), and returns
    `redirectUrl = redirect_uri?code=…&state=…&iss=…`.
  - The page navigates there. The code stays in the redirect URL as OAuth
    requires; it is short-lived and single-use.
- **Deny** calls `denyOAuthAuthorization(id)`, which returns a redirect with
  `error=access_denied`.
- An expired or used request shows a friendly "start again from Claude or
  ChatGPT" message.

**`POST /oauth/token`** (form-encoded; register `@fastify/formbody` or an
equivalent parser for this route)

- `authorization_code` grant:
  - Requires `code`, `code_verifier`, `client_id` and `redirect_uri` matching
    the request, and a `resource` that matches if sent.
  - The code is consumed atomically. If a code is reused, revoke the grant
    it produced.
  - Returns `{ access_token, token_type: "Bearer", expires_in, refresh_token,
    scope }` with `Cache-Control: no-store`.
- `refresh_token` grant:
  - Rotates the refresh token on every use.
  - Presenting an already-rotated refresh token revokes the whole grant.
  - Dead, expired or revoked tokens get `invalid_grant`.
- Errors use the RFC 6749 JSON error shape. Rate-limit with the existing
  `@nestjs/throttler`.

**`POST /oauth/revoke`** (RFC 7009): revokes the grant behind an access or
refresh token, and always returns 200.

**Tokens (my call).**

- Opaque random secrets with distinct prefixes (`svo_` for access, `svr_`
  for refresh), stored only as hashes.
- Access tokens expire after **1 hour**. Refresh tokens expire after **30
  days without use**, and rotation extends them. The grant itself lasts
  until revoked.
- Validated in `ApiTokenStrategy`:
  - `svo_` tokens resolve to an OAuth principal.
  - Reject them when expired, revoked or rotated, when the user is
    suspended, or when the grant's resource does not equal
    `MCP_RESOURCE_URL`.
  - Touch `lastUsedAt` on the grant, throttled.
- Refresh tokens are never accepted as bearer tokens.

**Data model (shape left to the builder).** It needs at least:

- a **grant**: user, client_id URL, client name snapshot, client host, scope,
  resource, createdAt, lastUsedAt, revokedAt
- **pending authorization requests and codes**: hashed, TTL, single use,
  PKCE challenge, redirect_uri, state
- **access and refresh tokens**: hashed, tied to a grant, with expiry and
  rotation linkage

Expired rows should be cleaned up. A scheduled job or lazy deletion is the
builder's choice. Deleting a user cascades.

### Client trust

CIMD means any HTTPS URL can act as a client_id, and its document can claim
any name. Rules:

- **Fetch safely.** HTTPS only, port 443, and no credentials or fragment in
  the URL. Resolve DNS and refuse private, loopback, link-local and
  metadata IPs. Allow at most 5 KB, a 5-second timeout and no redirects.
  Require the document's `client_id` to equal the URL. Cache by HTTP cache
  headers, bounded to 24 hours.
- **Allowlist client hosts for v1.** Default:
  - `claude.ai`, which covers claude.ai, Desktop, mobile, and Claude Code at
    `https://claude.ai/oauth/claude-code-client-metadata` with loopback
    redirects
  - `chatgpt.com`
  The list is configurable. Other hosts get a clear "this app is not
  supported yet" error. This shuts out phishing clients that name
  themselves "Claude".
- **Loopback redirects** (`http://localhost/…`, `http://127.0.0.1/…`, port
  ignored) are allowed only when the CIMD document lists them, as Claude
  Code's does.
- The consent page always shows the client_id host next to the
  self-declared name.

### Hosted MCP service (`integrations/mcp`)

New entry point `cli/hosted.ts` (bin `systemvitals-mcp-hosted`) and module
`src/hosted.ts`, alongside the private bridge, which is unchanged.

Environment:

- `SYSTEMVITALS_API_URL`: internal or public GraphQL URL
- `SYSTEMVITALS_MCP_ORIGIN`: `https://mcp.systemvitals.link`
- `SYSTEMVITALS_OAUTH_ISSUER`: the API issuer
- `SYSTEMVITALS_MCP_PORT`

It binds on `0.0.0.0` inside the container, since TLS ends at the proxy.

- **`GET /.well-known/oauth-protected-resource`** and
  **`…/oauth-protected-resource/mcp`** return:
  - `resource` = `{origin}/mcp`
  - `authorization_servers` = `[issuer]`
  - `scopes_supported` = `["health:read"]`
  - `bearer_methods_supported` = `["header"]`
  - `resource_name` = `"SystemVitals"`
- **`GET /health`** for the platform health check.
- **`POST /mcp`:**
  - Keeps the bridge's Host and Origin checks, body limit, content type
    check and `Cache-Control: no-store`.
  - Requires `Authorization: Bearer svo_…`. If it is missing or malformed,
    or the API answers 401 during credential discovery, respond **401**
    with `WWW-Authenticate: Bearer resource_metadata="{origin}/.well-known/oauth-protected-resource/mcp", scope="health:read"`.
    Also respond 401 when discovery reports a mode other than `OAUTH`.
  - Otherwise build a per-request server with `makeGql(apiUrl, token)` and
    the OAuth tool set, and run the stateless Streamable HTTP transport,
    as the bridge does today.
  - Answer a 403 from the API with 403. Map other upstream failures to a
    tool error, never to a generic 500 with internals.
- `credential.ts` maps `credentialMode: "OAUTH"` to the three OAuth tools.
- **Never log** `Authorization` headers or bodies.
- **Rate-limit per token and per IP** in the service or at the proxy;
  document which one is used.

### Frontend

- **Consent page** (above).
- **Account → Connected apps:**
  - Lists OAuth grants with client name, host, approval date and last use,
    through a session-only query.
  - Each row has Revoke, using a shadcn Dialog for confirmation.
  - Revoking a grant revokes its access and refresh tokens.
  - PAT management stays separate.
- **Connect AI agents wizard** (`app/(app)/agents`): add **Claude** and
  **ChatGPT** tabs.
  - Show the URL `https://mcp.systemvitals.link/mcp` with a copy button.
  - Give steps: Claude: Settings → Connectors → Add custom connector.
    ChatGPT: Settings → Apps → create a custom MCP connector, with OAuth
    authentication.
  - The ChatGPT tab notes that custom connectors depend on the ChatGPT plan
    and workspace settings.
  - Existing tabs stay as they are.

### Deployment and docs

- New `integrations/mcp/Dockerfile` with a repository-root context. Use
  the pinned Node 22.23.4 image, matching the API's runtime pin. Add it to
  `docker-compose.prod.yml` as an optional service.
- Production: a new Dokploy application `mcp` with auto-deploy from `main`,
  one replica, start-first, health check `/health`, and domain
  `mcp.systemvitals.link`.
- API env: `OAUTH_ISSUER`, `MCP_RESOURCE_URL` and
  `OAUTH_ALLOWED_CLIENT_HOSTS`, in validation, `.env.example` and
  `DEPLOYMENT.md`.
- Release order: deploy the API first. The OAuth endpoints stay inert until
  `MCP_RESOURCE_URL` is set. Then deploy the MCP service, then the frontend.
- Update:
  - root `AGENTS.md`: a short paragraph on OAuth connector access rules,
    following the account-overview and PAT paragraphs
  - `integrations/mcp/README.md`: a hosted connector section for Claude
    and ChatGPT
  - `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, and the privacy page: a
    sentence that connected AI apps receive health data the user approves
    and can revoke

### Testing

- **API unit tests (Jest)**
  - Metadata document.
  - Every authorize validation branch, including no redirect on a bad
    client or redirect URI.
  - The CIMD fetcher: SSRF refusals, size and time limits, `client_id`
    mismatch, host allowlist.
  - PKCE verification.
  - Code single-use and reuse revocation.
  - Refresh rotation and reuse detection.
  - Revocation.
  - The `health:read` operation allowlist: every other operation is
    forbidden, including `check`, `checks`, `me` and all mutations.
  - `checkEvidence` and `healthOverview` membership checks.
  - `healthOverview.reason` is never a raw error.
  - The return-type walk test that keeps `CheckModel` out of OAuth reach.
  - Approval fails without the binding cookie, or with a cookie from
    another request.
  - Impersonated sessions cannot approve.
- **API e2e**
  - The full flow against the local test database: authorize, approve
    through GraphQL with a session, exchange the code, call
    `accountDownChecks` with the access token, refresh, revoke, then get a
    401.
  - A token cannot read `check { target }` or call `accountOverview`.
  - Leaving an organization drops it from results.
- **MCP (Vitest)**
  - The 401 and `WWW-Authenticate` shape.
  - Protected resource metadata.
  - Host and Origin rejection.
  - Rejection of non-OAuth credentials.
  - The OAuth tool set and annotations, including `title` on every tool in
    every mode.
  - `get_health_overview` arguments.
  - The pack smoke test includes the new bin.
- **Frontend (Vitest)**
  - Consent states: loading, logged out redirect, approve, deny, expired.
  - Connected apps list and revoke.
  - The wizard tabs.
- **Manual acceptance**
  - Add the connector in claude.ai and in ChatGPT against staging
    (`api-staging` and a staging MCP host).
  - Ask "what's down right now?" and "how was uptime this week?".
  - Revoke under Account and confirm the next call fails and prompts a
    reconnect.

## Left to the builder

- Exact Prisma models, table names and indexes, following `@map` and
  `@@map` snake_case and `cuid()` IDs.
- The OAuth error page's look.
- Where cleanup of expired rows runs.
- The rate-limit numbers.
- Whether the MCP service calls the API over the internal network or the
  public URL.
- Whether `lastUsedAt` is throttled or updated on every request.
- Wording of tool descriptions and titles, within the rules above.
- How the frontend consent route fits the existing layout groups.
