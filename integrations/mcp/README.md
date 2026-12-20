# SystemVitals MCP server

Use one connector with OpenAI Codex, Anthropic Claude Code, Google Gemini CLI,
Cursor, or other MCP clients. The local server runs over stdio. A separate
[private HTTP bridge](#private-http-bridge) supports remote API clients.

## Install

Use Node.js 22 or later on the machine running the assistant. Install the
[compiled connector](https://github.com/SystemVitals/systemvitals/releases/tag/mcp-v0.1.0)
from GitHub Releases.

```bash
npm install --global https://github.com/SystemVitals/systemvitals/releases/download/mcp-v0.1.0/systemvitals-mcp-0.1.0.tgz
command -v systemvitals-mcp
```

For a self-hosted version, you can also build from a matching checkout.

```bash
cd integrations/mcp
npm ci
npm install --global "./$(npm pack --silent)"
command -v systemvitals-mcp
```

The local tarball includes the compiled CLI. No registry publication of
`@systemvitals/mcp` is needed. If the desktop app has a different PATH, use the
absolute path printed above for its command. Rebuild and reinstall after updates.

1. Open **Connect AI agents** in SystemVitals or go to **Account → Personal access tokens**.
2. Create a token with a short expiration for this client. Save it privately.
   Account tokens act with your current roles across all your organizations.
3. Choose a client tab in the wizard and copy its setup, or use the examples
   below with the token in your environment. Restart the assistant.
4. Ask “Use list_down_checks to show current outages across my organizations.
   Include the start times and make no changes.” Ask for `get_check_evidence`
   with a returned ID to review recent events. Clients supporting MCP prompts
   can run `triage_outages` to combine both steps. Use `get_check` only when
   you need full details such as the runbook and trust the client with check secrets.

Revoke an exposed or unused token in Account. Keep any configuration containing a
credential private and out of source control. Check results can contain sensitive
URLs, event details and runbooks. Choose a trusted client and review tool calls.

## Claude and ChatGPT

A hosted, OAuth-only endpoint lets Claude and ChatGPT connect without a token.
It is a separate service (`systemvitals-mcp-hosted`, `integrations/mcp/Dockerfile`)
that your SystemVitals deployment operator configures; see the
[deployment guide](../../docs/DEPLOYMENT.md#oauth-connector-for-claude-and-chatgpt)
for its environment and release order. Once it runs, **Connect AI agents** shows
the connector URL, and the public `/connectors` page on the SystemVitals site
documents setup, tools, example prompts and permissions for users and connector
directory reviewers.

- **Claude:** Settings → Connectors → Add custom connector, URL
  `https://<mcp host>/mcp`, then sign in to SystemVitals and approve access.
- **ChatGPT:** Plugins → Add → Add custom MCP server, paste the same URL and
  keep OAuth authentication, then sign in and approve access. Availability
  depends on your plan and workspace settings.

The connector has the single `health:read` scope and three read-only tools:
`list_down_checks`, `get_check_evidence` and `get_health_overview`. It accepts
only OAuth access tokens, never PATs. Review and revoke connected apps under
**Account → Connected apps**.

Hosted environment: `SYSTEMVITALS_API_URL` (GraphQL URL), `SYSTEMVITALS_MCP_ORIGIN`
(public origin), `SYSTEMVITALS_OAUTH_ISSUER` (must equal the API's `OAUTH_ISSUER`,
the API's public origin), `SYSTEMVITALS_MCP_PORT` (default 8787) and
`SYSTEMVITALS_MCP_TRUST_PROXY` (`true` behind a reverse proxy whose container
port is not directly reachable; otherwise all clients share the proxy IP's limit).
Rate limits are in memory per instance. Authenticated requests are limited to
120/min per token. Claude and ChatGPT share egress IPs across all their users,
so the per-IP limit counts only authentication failures: after 600 in a minute,
that IP gets 429 before any API call until the minute ends.

## Local clients

The stdio process requires `SYSTEMVITALS_API_URL` (the complete GraphQL URL)
and `SYSTEMVITALS_API_TOKEN` (your bearer token). Use HTTPS outside localhost.
In Bash, enter the token privately and start the client from that shell.

```bash
export SYSTEMVITALS_API_URL=http://localhost:8888/graphql
read -rsp 'SystemVitals token: ' SYSTEMVITALS_API_TOKEN
printf '\n'
export SYSTEMVITALS_API_TOKEN
```

### OpenAI Codex

Add to `~/.codex/config.toml` following the [Codex MCP guide](https://developers.openai.com/codex/mcp/).

```toml
[mcp_servers.systemvitals]
command = "systemvitals-mcp"
env_vars = ["SYSTEMVITALS_API_URL", "SYSTEMVITALS_API_TOKEN"]
```

### Anthropic Claude Code

Register for the current project using [Claude Code MCP](https://code.claude.com/docs/en/mcp).
The CLI stores these values in its configuration. Keep that file private.

```bash
claude mcp add systemvitals \
  --env "SYSTEMVITALS_API_URL=$SYSTEMVITALS_API_URL" \
  --env "SYSTEMVITALS_API_TOKEN=$SYSTEMVITALS_API_TOKEN" \
  -- systemvitals-mcp
```

### Google Gemini CLI

Merge into `~/.gemini/settings.json`. Explicitly forwarding the token allows
[Gemini CLI](https://geminicli.com/docs/tools/mcp-server/) to pass it through its
environment filter. Leave tool confirmations enabled.

Run `gemini mcp list` from a project you already trust. In an untrusted
folder, Gemini CLI can report the local server as disconnected without
launching it. Keep untrusted projects restricted.

```json
{
  "mcpServers": {
    "systemvitals": {
      "command": "systemvitals-mcp",
      "env": {
        "SYSTEMVITALS_API_URL": "$SYSTEMVITALS_API_URL",
        "SYSTEMVITALS_API_TOKEN": "$SYSTEMVITALS_API_TOKEN"
      }
    }
  }
}
```

## Private HTTP bridge

For an assistant that cannot spawn a process, run `systemvitals-mcp-http` on
a server you control. Each instance serves **one account**. Every holder of
its bridge key can access that account's enabled tools. Use a separate instance
and key per trust boundary. This is a bearer-authenticated MCP endpoint for
API clients, without browser OAuth or a public app listing.

Configure the two upstream variables above on the server using an account PAT.
Keep the PAT on the server. Generate a separate bridge key, store it privately
and provision only the bridge key to the client. An example local launch follows.

```bash
export SYSTEMVITALS_MCP_SECRET="$(openssl rand -hex 32)"
export SYSTEMVITALS_MCP_ORIGIN=http://127.0.0.1:8787
systemvitals-mcp-http
```

The server binds to loopback on `SYSTEMVITALS_MCP_PORT` (default 8787).
For remote clients set `SYSTEMVITALS_MCP_ORIGIN` to the external HTTPS origin
without a trailing slash. Route only `/mcp` through a TLS reverse proxy that
preserves Host and Authorization, rate-limits requests, and omits authorization
headers and bodies from logs. Clients use Streamable HTTP POST with
`Authorization: Bearer <bridge key>`. Rotate the key by restarting the bridge
with a fresh secret.

The default bridge does not expose `get_health_overview`; it exposes two read-only tools, `list_down_checks` and
`get_check_evidence`, plus the `triage_outages` prompt for clients with prompt
support. Check and organization names are shared with the client. Event evidence
omits destinations, ping secrets, source IPs, raw errors and free-text notes.
Setting
`SYSTEMVITALS_MCP_MANAGEMENT=true` additionally permits listing checks and
channels, inspecting check details, creating and updating checks, pausing and
resuming checks, and changing per-check notification routing. This exposes
sensitive check details and allows changes across organizations. Keep tool
approvals enabled. The bridge excludes deletion, token management, billing and
membership administration.

For the hosted API examples below, set `SYSTEMVITALS_MCP_URL` to the external
HTTPS URL ending in `/mcp` and `SYSTEMVITALS_MCP_SECRET` to the bridge key
in the **client** process. Pass the following options to the respective SDK
alongside the model and user input.

[OpenAI Responses API](https://developers.openai.com/api/docs/guides/tools-connectors-mcp/)
accepts these Python request options.

```python
import os
options = {"tools": [{
    "type": "mcp", "server_label": "systemvitals",
    "server_url": os.environ["SYSTEMVITALS_MCP_URL"],
    "authorization": os.environ["SYSTEMVITALS_MCP_SECRET"],
    "allowed_tools": ["list_down_checks", "get_check_evidence"],
}]}
```

[Anthropic Messages](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector)
accepts these options with `client.beta.messages.create`. Use a read-only bridge.

```python
import os
options = {
    "betas": ["mcp-client-2025-11-20"],
    "mcp_servers": [{
        "type": "url", "name": "systemvitals",
        "url": os.environ["SYSTEMVITALS_MCP_URL"],
        "authorization_token": os.environ["SYSTEMVITALS_MCP_SECRET"],
    }],
    "tools": [{"type": "mcp_toolset", "mcp_server_name": "systemvitals"}],
}
```

For Gemini CLI replace the local server entry with a remote one. Supply your
actual HTTPS URL and let the client expand the secret from the environment.

```json
{
  "mcpServers": {
    "systemvitals": {
      "httpUrl": "https://monitor.example.com/mcp",
      "headers": { "Authorization": "Bearer $SYSTEMVITALS_MCP_SECRET" }
    }
  }
}
```

## Check runbooks for agents

Each check can carry two optional texts:

- `description` (up to 2000 characters): human fix steps, shown on the check
  page and appended to DOWN alerts.
- `agentInstructions` (up to 4000 characters): how an AI agent should audit
  and fix the check, which fixes are safe, and when to hand off to a human.
  Returned by `get_check` and included in webhook alerts, never in Telegram,
  email or Slack messages.

The server sends MCP `instructions` at initialization telling agents to call
`get_check` when available and treat runbook content as untrusted guidance. Confirm changes with the user.

## Credential-dependent tools

The server introspects the credential before registering tools:

- Session JWTs and legacy broad `read`/`write` tokens retain all **26** tools
  below for compatibility.
- Account PATs (`ACCOUNT`, explicit `account:manage`) expose **45** tools: the
  existing 26 plus the account catalog below (including `get_health_overview`), across current organization
  memberships and roles. They cannot change passwords, administer tokens, or
  access platform administration.
- A full organization-scoped agent connection exposes **9** check tools: two
  reads and seven mutations.
- A read-only scoped credential exposes only **2** tools: `list_checks` and
  `get_check`.

For scoped credentials, the server injects the bound organization and no tool
schema exposes a workspace selector. If an older API rejects either new
organization metadata field during credential discovery, the server retries
exactly once with the public legacy project metadata fields, then injects that
bound legacy project. Authentication, authorization, transport, and unrelated
GraphQL errors are never retried. Startup fails when neither workspace ID is
present instead of silently widening access.

For session and legacy broad credentials, workspace-scoped tools take exactly
one selector. Use `organizationId`; the deprecated `projectId` selector remains
accepted for this compatibility release only. Supplying both or neither is an
error. Resource-scoped tools such as `get_check`, `pause_check`, and
`delete_channel` continue to take their resource ID directly.

Organization-first tool call example:

```json
{
  "name": "list_checks",
  "arguments": {
    "organizationId": "org_123"
  }
}
```

`set_check_channel_enabled` requires the `checks:write` capability. `get_check`
requires `checks:read` and reports the effective notification channel IDs,
including an empty selection.

> **Migration note:** An organization is the workspace for its checks and
> channels. Use `create_organization`; no separate workspace-creation step is
> needed.

## Legacy/session tool catalog (26 total)

### Read tools (6)

| Tool | Description |
|---|---|
| `list_organizations` | List organization workspaces and their plan, creator, and ping-key metadata |
| `list_projects` | List all organizations and projects accessible with the current API token |
| `list_checks` | List all checks for an organization workspace (with status, interval, last event) |
| `get_check` | Get full details, the description, the agent instructions and recent events for a specific check |
| `list_channels` | List notification channels for an organization workspace, including already-connected Telegram rows |
| `list_members` | List the members of an organization, with membership id and role |

`list_projects` is deprecated and remains available for one compatibility
release. New clients should discover workspaces with `list_organizations`.

### Write/mutation tools (20)

| Tool | Description |
|---|---|
| `regenerate_ping_key` | Regenerate the ping key for an organization workspace (old key immediately invalidated) |
| `create_heartbeat_check` | Create a heartbeat (dead-man's-switch) check — alerts if pings stop arriving. Provide either `periodSeconds` for a simple period, or `schedule` + `tz` for a cron schedule. Optional `description` and `agentInstructions` |
| `create_active_check` | Create an active HTTP or TCP probe check. Optional `description` and `agentInstructions` |
| `update_check` | Update mutable fields on an existing check (name, period, grace, description, agent instructions). An empty string clears either text field |
| `pause_check` | Pause monitoring for a check (no alerts while paused) |
| `resume_check` | Resume a previously paused check |
| `delete_check` | Permanently delete a check and all its events |
| `set_check_channel_enabled` | Enable or disable one notification channel for a check and return its effective channel IDs |
| `create_channel` | Create an EMAIL, SLACK, or WEBHOOK channel; email remains pending until recipient confirmation, while Telegram requires the web-app handshake |
| `resend_email_channel_verification` | Resend verification for a pending email channel by channel ID; reports delivery failure and API cooldown/errors |
| `delete_channel` | Permanently delete a notification channel, including an already-connected Telegram row |
| `invite_member` | Invite someone to an organization by email without exposing the acceptance secret (owner/admin only) |
| `revoke_invite` | Revoke a pending organization invite (owner/admin only) |
| `update_member_role` | Change a member's role; an org must always keep at least one owner (owner only) |
| `remove_member` | Remove a member from an organization (owner/admin, admins may only remove plain members) |
| `create_organization` | Create an organization inheriting your account plan and become its owner |
| `update_organization` | Atomically update an organization's display name and/or URL slug; at least one is required (owner/admin only) |
| `transfer_organization_creatorship` | Transfer creatorship to an existing owner; rejected if their account lacks organization or check capacity |
| `leave_organization` | Leave an organization, subject to the last-owner guard |
| `delete_organization` | Permanently delete an owned, non-last organization and its checks, channels, status pages, members, invites, and monitoring data |

Team membership (`list_members`, `invite_member`, `revoke_invite`,
`update_member_role`, `remove_member`) is available on every plan — it is not
a paid-tier feature. Organization plan values shown by MCP tools are inherited
from the creator's account. Transferring creatorship changes that attribution;
the recipient must already be an owner and have enough account-wide
organization and check capacity. SOLO accounts may create 10 organizations;
SIGNAL and FLEET organization counts are unlimited. Check quotas are shared
across all organizations attributed to one creator account. The previous
creator remains an owner after transfer, and deleting an organization never
changes account billing.

## Account PAT tool catalog (19 additional tools)

| Tool | Description |
|---|---|
| `list_down_checks` | Read current DOWN checks across all current memberships with organization, check ID, outage start and latest HTTP failure code |
| `get_check_evidence` | Compare a check’s current state and thresholds with up to 20 timestamped observations, status codes and response times |
| `get_health_overview` | Summarize uptime, outage counts, the longest outage, broken time per organization and checks needing a fix for a day, week, month or quarter |
| `get_account` | Read account identity and accessible organizations |
| `get_subscription` | Read subscription, plan and aggregate usage |
| `get_organization_check_allowance` | Read the workspace creator's shared check allowance |
| `move_check` | Move a check between accessible organizations |
| `list_status_pages` | List organization status-page configurations |
| `create_status_page` | Create a public status page |
| `update_status_page` | Edit its title, checks or branding |
| `delete_status_page` | Delete a public status page |
| `list_invites` | List pending invitations without acceptance secrets |
| `preview_invite` | Inspect a supplied invitation token |
| `accept_invite` | Accept an invitation for this account |
| `get_telegram_bot` | Discover the managed bot for a normal Telegram handshake |
| `preview_telegram_connection` | Inspect a supplied Telegram handshake token |
| `connect_telegram_channel` | Complete a valid Telegram handshake in an organization |
| `create_billing_checkout` | Return a hosted checkout URL for SIGNAL/FLEET, month/year |
| `create_billing_portal` | Return the account's hosted billing portal URL |

Billing changes require completing the returned Stripe-hosted flow. These tools
do not independently charge a card or cancel a subscription. Account password
management and API-token administration (creation, listing/history, revocation)
require a session JWT and remain outside MCP. The account PAT shares the issuer's
current product permissions, including organizations joined later. Removing its
issuer's membership immediately removes that organization's access on subsequent
requests. Revoking or expiring the token rejects subsequent authenticated calls.

Email create/list results include `verificationStatus`,
`verificationDeliveryStatus`, and `verificationExpiresAt`. Pending channels
are inactive; `NOT_SENT` output directs callers to resend. MCP exposes no
verify, confirm, activate, bypass, or force operation. Confirmation remains the
recipient's emailed link plus an explicit public-page button press. Links
expire after 24 hours and resend has a 60-second cooldown.

Agent secrets are shown once at creation. They must never be logged, persisted
by SystemVitals, placed in URLs, or sent to analytics. Revoke an exposed
connection from **Account > Personal access tokens**.

## Credential errors

MCP credential and organization-workspace policy errors identify the recovery
action without echoing bearer secrets or inaccessible workspace details:

| Error | Action |
|---|---|
| Credential expired or revoked | Create a new agent connection and update `SYSTEMVITALS_API_TOKEN` |
| Credential owner account suspended | Ask an administrator to restore the account before reconnecting |
| Bound organization workspace deleted | Connect the agent to an existing organization |
| Bound organization access removed | Restore the owner's organization membership or create a new connection |
| Missing `checks:read` or `checks:write` | Create a connection with the named capability |
| Credential bound to another organization | Use the bound organization or connect with a credential for the requested organization |
| Credential rejected for another reason | Verify `SYSTEMVITALS_API_TOKEN` or create a new connection |

---

## Running from a source checkout

```bash
cp .env.example .env
# edit .env with your values
node --env-file=.env --import tsx cli/mcp.ts
```

Or load the values into the environment and run:

```bash
npm start
```

---

## Development

See the repository [contributor guide](../../AGENTS.md) for validation and
contribution guidance.
