# SystemVitals contributor guide

SystemVitals is a Node.js 22 monorepo. Use npm in every project; this repository does not use a root workspace.

Run validation from the relevant directory:

- `database/`: `npm ci && npm test`
- `api/`: `npm ci && npm run lint && npx tsc --noEmit && npm test && npm run test:e2e`
- `frontend/`: `npm ci && npm run lint && npx tsc --noEmit && npm test`
- `worker/`: `npm ci && npx tsc --noEmit && npm test`
- `integrations/mcp/`: `npm ci && npx tsc --noEmit && npm test`

Docker build contexts are intentional: build the API and worker from the repository root (`-f api/Dockerfile .` and `-f worker/Dockerfile .`), and build the frontend from `frontend/` (`-f frontend/Dockerfile frontend`).

CI installs database, API and worker dependencies in parallel, then generates
Prisma and migrates the database before testing. Keep database-backed suites
sequential. Build all four images on the same runner and wait for each build
to succeed before the combined API, worker and frontend smoke test.

Organizations are the only public workspace. Each organization owns exactly
one internal project used by existing relations, authorization, workers, and
job payloads. New public operations use `organizationId`; deprecated
`projectId` inputs and fields remain compatible for this release only, and
existing project-scoped tokens remain valid. `createProject` is removed because
organization creation provisions the workspace. The next cleanup release
removes the deprecated public project surface, but physical removal of the
internal project table requires a separate approved design.

Authenticated account-session and account-PAT organization members can query
`organizationCheckAllowance` for the creator account's aggregate check usage,
limit, and remaining allowance; the response never exposes creator identity
data.

Authenticated sessions and account PATs can query `accountOverview` for broken
checks and outage time across every organization in the caller's current
memberships, re-read on each request so leaving an organization drops it at
once. Scoped and legacy tokens are rejected with `Account session required`.
Organizations appear only as `OverviewOrganization { id name slug }`; the
response never exposes creator identity data.

The signed-in header, favicon, organization switcher and AI workspace share
one `accountDownChecks` poll. Use 15 seconds in the foreground and 60 seconds
when hidden for the favicon. Other checks pause when hidden. Return only
membership-scoped DOWN rows with check and organization identity, type, open
outage start and latest HTTP failure code. Access follows `accountOverview`.

The `/agents` page builds read-only investigation prompts from live results.
Never interpolate URL input, targets, runbooks or raw errors into a prompt.
Anonymous snapshots omit check and organization identifiers. MCP exposes
`list_down_checks`, `get_check_evidence` and the `triage_outages` prompt only
to ACCOUNT credentials. The optional HTTP bridge serves one account with an
independent key and an explicit tool allowlist, read-only by default.

Personal access tokens use the explicit `account:manage` scope, no workspace
binding, and `ACCOUNT` credential discovery mode. They delegate public product
operations across the issuer's current organization memberships plus GraphQL
billing checkout/portal links. Keep the public operation allowlist explicit;
password changes, token administration, and platform administration are excluded.
Only non-impersonated sessions may issue PATs. Reject workspace-bound or mixed-scope
account credentials. Scoped and legacy token access stays compatible. MCP account
tools are registered only for ACCOUNT credentials; hosted Stripe pages complete
billing changes. Token secrets bypass Apollo caching and are displayed only once.

OAuth connector access lets Claude and ChatGPT read health data. Tokens carry
only the `health:read` scope and an explicit operation allowlist; those
operations return slim types only, never `CheckModel`. Clients are identified by
a Client ID Metadata Document (CIMD) URL whose host is in
`OAUTH_ALLOWED_CLIENT_HOSTS`. Consent is browser-bound: a host-only cookie on the
issuer host ties the decision to the browser that began the flow. Only sessions
may approve consent or manage connected apps. The
hosted MCP endpoint (`integrations/mcp/cli/hosted.ts`) accepts only `svo_` tokens.
OAuth stays inert until `OAUTH_ISSUER` and `MCP_RESOURCE_URL` are set; see
`docs/DEPLOYMENT.md` for the variables, same-site and proxy requirements.
The public `/connectors` guide is the documentation linked from directory
listings; keep its tools, scope and setup steps in step with the hosted
connector. Connector tool descriptions state facts: they never instruct the
model or name other tools.

Never commit credentials, production data, generated keys, or local `.env` files. Keep `.env.example` files limited to safe placeholders. The `docker-compose.infrastructure.yml` file is a generic stateful infrastructure template and must never contain production values, identifiers, hosts, or credentials.

Keep pull requests focused, add tests for behavior changes, and update public documentation when a user-visible workflow, deployment contract, or API changes.

Error monitoring is optional and environment-driven. Keep Sentry initialization
before framework startup; preserve request/user/breadcrumb omission because
monitoring URLs and jobs can contain bearer credentials. The worker captures
failed jobs and queue/scheduler errors without attaching job payloads.

Sentry captures HttpException 5xx (including GraphQL) and swallowed alert-provider failures while preserving expected 4xx responses and per-channel success behavior. Node startup remains fatal after flushing; shutdown failures are reported before exit. Exception messages/causes and extra data are scrubbed.

## Node runtime security

Container builds use Node.js 22.23.4 or a newer security patch in the same major to address CVE-2026-111497. Keep exact patched image tags and local runtime pins aligned. Rebuild and redeploy every affected image; restarting an existing image does not update Node.
