# SystemVitals Frontend

Next.js App-Router UI; a pure API client of the SystemVitals api.

## Development

```bash
npm run dev   # starts on port 9999
```

## Environment Variables

| Variable | Description |
|---|---|
| `NEXT_PUBLIC_API_URL` | Base URL of the SystemVitals API (default: `http://localhost:8888`) |

Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_API_URL` to point at the api.

## Agent credentials

The Pulse interface uses teal actions, ink panels and red DOWN indicators.
The `/agents` workspace uses the current outage list and validates `?check=`
against it. The selected client opens the existing token wizard with that
client preselected. Users can also copy a read-only MCP prompt or a snapshot
with names and identifiers omitted. See `lib/incident-brief.ts`.

Account > Personal access tokens creates and revokes account-wide personal access
tokens. The shared token wizard uses a GraphQL mutation with Apollo's
`no-cache` policy, asks only for a required name and an expiration, displays the
secret once in a numbered copy → connect → try result (the agent client is chosen
there, since the token is the same for every client), and protects uncopied results on navigation ("Close without saving the
token?" — the token stays active). Account-token MCP setups name the server
`systemvitals`. If creation has an unknown outcome, reviewing connections explicitly
refreshes history so a potentially active token can be revoked.

Account tokens manage product resources across current organization permissions
and obtain hosted billing links. Password and token administration stay with the
login session. The organization Connect agent buttons and separate navigation entry are
retired; the old URL redirects to `/account#personal-access-tokens`. Existing
scoped credentials remain available in account-wide history for revocation. The wizard uses the locally
[installed MCP executable](../integrations/mcp/README.md#install) for Codex,
Claude Code, Gemini CLI, Cursor and universal JSON. Gemini reads the token from
the environment. Copying that setup alone does not save the one-time secret.

## App shell and UI conventions

- The sidebar always names the current organization ("Workspace") and groups
  navigation by scope: All organizations (overview, AI agents), Monitoring (dashboard, channels, status pages),
  Organization (members, organizations), and Personal (billing, account). The
  mobile drawer reuses the same sections and organization switcher.
- One shared `accountDownChecks` poll feeds the outage menu, organization badges,
  AI workspace and tab icon. It runs every 15 seconds in visible tabs, requests
  a 60-second interval in the background, and refreshes on return. Browsers may
  suspend background tabs. A failed refresh shows an unavailable state with a
  retry button. The temporary 1–99 or 99+ icon clears on recovery, error or sign-out.
- `/overview` is account-wide and ignores the organization switcher. It runs
  the `accountOverview` query, polls while the tab is visible, and keeps the
  range in `?range=` (`24h`, `7d`, `30d`, `90d`, default `30d`). Charts and
  tables live in `components/overview/`. While a new range loads, the previous
  result stays on screen, dimmed, and its labels follow the data shown. The
  outage timeline draws the API's merged spans (at most 200 per check); a
  merged span's tooltip gives its outage count and summed broken time. The
  Longest outage tile and the table's ONGOING tag both read
  `longestOutageOngoing`. The query uses `cache-and-network`, so a revisit
  fetches immediately instead of showing a cached result until the first poll.
  A dismissed error stays closed while the same failure repeats, and is
  reported again after any successful load; if the first load fails, the page
  shows "Couldn't load the overview." with a Retry button.
- `AuthProvider` clears the Apollo store on login, token sign-in, and logout,
  so one account never sees another's cached results in the same tab.
- Signed-in pages start with `components/app/page-header.tsx` and rely on the
  layout's padding rather than adding their own.
- Check statuses render as plain-language labels (`Up`, `Down`, `Late` for
  `GRACE`, `Waiting` for `NEW`, `Paused`) via `components/status-badge.tsx`.
- `lib/format.ts` provides `formatSpan` (exact durations such as "1 min 30 sec")
  and `formatRelativeTime` ("5 minutes ago", "in 30 days"); pair relative times
  with an absolute `title`.
- The dashboard sorts checks by severity (down, late, waiting, up, paused),
  offers status filters, and offers search for any nonempty list. Check pages
  provide pause/resume and a confirmed delete.
- Check pages show the optional "How to fix" description and agent
  instructions in their own cards; both are edited in the edit-check dialog
  and sent only when they change (an empty value clears them).
- Destructive actions (deleting a check, removing a member, revoking a token)
  always confirm in a shadcn Dialog.

## Error monitoring

Sentry project: `nexus/systemvitals-frontend` at https://sentry.nihey.org. Set
`SENTRY_DSN` and `SENTRY_ENVIRONMENT` in the deployment environment. A blank
DSN disables monitoring; tests never send events. Error events omit request
data, user identity, and breadcrumbs. Tracing and SDK logs are disabled.
Set `NEXT_PUBLIC_SENTRY_DSN` at build time for browser errors. Optional source
map uploads require a build-only `SENTRY_SELF_HOSTED_AUTH_TOKEN`, `SENTRY_URL`,
`SENTRY_ORG`, and `SENTRY_PROJECT`; never expose the token publicly.

Source-map uploads use a dedicated self-hosted `SENTRY_SELF_HOSTED_AUTH_TOKEN` supplied only to the build process. Never add it to runtime environments, Docker build arguments or image ENV; Docker uploads require a BuildKit secret mount or a separate CI upload step.

Local build-only handoff: `/home/nihey/devel/nihey-os/.state/sentry/build-env/nexus-systemvitals-frontend.env` (outside Docker build contexts; mode 0600). Export it only for the build/upload command. Runtime DSN overlays contain no upload token.
