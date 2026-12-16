# SystemVitals

[![CI](https://github.com/SystemVitals/systemvitals/actions/workflows/ci.yml/badge.svg)](https://github.com/SystemVitals/systemvitals/actions/workflows/ci.yml)

<p align="center">
  <img src="frontend/app/icon.svg" width="96" alt="SystemVitals logo">
</p>

SystemVitals is an open-source uptime and cron-job monitoring platform. It
combines passive heartbeat monitoring with active HTTP, TCP, and ping checks,
per-check notification routing, check descriptions that carry fix instructions
into DOWN alerts, optional per-check instructions for AI agents, public status
pages, and an MCP integration.

Visit [systemvitals.link](https://systemvitals.link) or clone the project:

```bash
git clone https://github.com/SystemVitals/systemvitals.git
cd systemvitals
```

## Prerequisites

- Node.js 22
- npm
- Docker (for PostgreSQL and Redis)
- tmux (for `./dev.sh`)

## Local development

Copy the example environment files before starting services. Keep real values in untracked `.env` files.

```bash
cp api/.env.example api/.env
cp frontend/.env.example frontend/.env
cp worker/.env.example worker/.env
./dev.sh
```

`./dev.sh down` stops the local stack.

## Install and test

Run commands from each project directory:

| Project | Install | Validate |
| --- | --- | --- |
| `database` | `npm ci` | `npm test` |
| `api` | `npm ci` | `npm run lint && npx tsc --noEmit && npm test && npm run test:e2e` |
| `frontend` | `npm ci` | `npm run lint && npx tsc --noEmit && npm test` |
| `worker` | `npm ci` | `npx tsc --noEmit && npm test` |
| `integrations/mcp` | `npm ci` | `npx tsc --noEmit && npm test` |

## Architecture

The Next.js frontend communicates with the NestJS API, which stores monitoring
data in PostgreSQL and schedules background work through Redis and BullMQ. An
organization is the sole public workspace; one internal project per
organization preserves existing relational and worker contracts. The worker
performs probes and delivers alerts. The Prisma package is the shared database
schema source of truth. See
[the architecture reference](docs/ARCHITECTURE.md).

## Notification routing

Each check selects from the globally enabled notification channels in its
organization workspace. Selected channels receive a notification only when a
future monitoring event changes the check to `DOWN`, and again when it actually
recovers from `DOWN` to `UP`. Changing a selection does not send a notification
for the check's current state.

All enabled organization channels are selected by default. Channels enabled
later also become selected unless they were explicitly turned off for that
check. The dashboard and check detail page let users turn individual channels
on or off, including turning every channel off with a clear
`Notifications off` warning.

## Finding outages

The signed-in header shows the number of checks down across all your organizations.
Open the dropdown for the latest HTTP failure code or missed heartbeat, when
the outage began, and links to the check, AI investigation and outage history.
The workspace switcher shows counts beside affected organizations. The browser
tab badge counts up to 99, then shows 99+. Late heartbeats are separate from
DOWN checks. The dashboard puts failures first and supports search and status
filters.

## Investigating with AI

Open **AI agents** or select **Investigate with AI** on a failing check.
Choose a diagnosis, timeline or draft update. **With MCP** prepares a prompt
for a connected agent to look up current evidence. **Without MCP** prepares
a snapshot with numbered checks, failure signals and UTC outage times. It
omits names, identifiers, URLs and raw errors. Review the prompt and paste it
into your AI client. The app sends nothing to a model automatically.

## Personal access tokens for agents

[Install the MCP server](integrations/mcp/README.md#install) for OpenAI Codex,
Anthropic Claude Code, Google Gemini CLI, or other MCP clients. The optional
[private HTTP bridge](integrations/mcp/README.md#private-http-bridge) supports
hosted API clients. Use `list_down_checks` and `get_check_evidence` for current
outages and recent events. Clients supporting MCP prompts can run `triage_outages`.

Open **Account > Personal access tokens > Create personal access token** to delegate
account management to an agent. Name the token and pick an expiration (account
tokens default to 30 days; the form shows the resulting date), then create it. The
result walks through three steps: copy the token (it is shown only once), choose
your agent and paste the generated Claude Code, Codex, Gemini CLI, Cursor, universal MCP, or
GraphQL/cURL setup, and try a suggested prompt. Closing without copying asks for
confirmation because the token stays active; revoke it from the same page if its
secret was lost. The token list shows active tokens first with relative created,
last-used, and expiry times, followed by revoked and expired tokens.

A personal access token manages organizations, checks, notification channels,
members, invitations, status pages, and check moves across every organization
you can currently access. It follows your current organization roles, membership
and plan limits, including organizations you join later. It can read account
subscription/usage and obtain hosted billing checkout or portal links; billing
changes are completed on Stripe's hosted pages. Password changes, token
administration, and platform administration require your login session.

Existing organization-scoped credentials stay valid and can be revoked from
Account. The former Agent connections URL redirects to Account's personal-token
section; the token list includes credentials from all organizations. See the
[MCP guide](integrations/mcp/README.md) for tool coverage and client configuration.

## Organization workspace compatibility

This compatibility release makes the organization the only public workspace.
Organization creation automatically provisions its one internal project, and
the public `createProject` operation has been removed. New GraphQL and MCP
clients use `organizationId`; deprecated `projectId` inputs, fields, and tools
remain functional for this release only. Existing project-scoped API tokens
continue to work unchanged.

Before upgrading a self-hosted installation, run the read-only workspace
preflight:

```bash
cd database
npm run preflight:organization-workspaces
```

If any organization has zero or multiple internal projects, both the preflight
and migration abort without writes. Reconcile that data deliberately before
retrying; the migration never selects, creates, merges, moves, or deletes
workspace data automatically. The next cleanup release removes the deprecated
public project surface, but does not necessarily remove the internal project
table.

## Self-hosting

See [deployment documentation](docs/DEPLOYMENT.md) for Docker Compose and zero-downtime Dokploy deployment options.

## Contributing and support

- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Support](SUPPORT.md)
- [Apache-2.0 license](LICENSE)

## Self-hosted Sentry configuration

The production Compose stack accepts `SENTRY_API_DSN`, `SENTRY_WORKER_DSN`,
and `SENTRY_FRONTEND_DSN`, plus `SENTRY_ENVIRONMENT` (default `production`).
The frontend DSN/environment are also Docker build arguments, so browser
configuration changes require rebuilding the image. Source map auth tokens
are optional build-only secrets and are never placed in Docker image ENV.
