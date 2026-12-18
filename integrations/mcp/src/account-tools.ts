import { z } from "zod";
import type { ToolDef } from "./tools.js";

// These operations are registered only for explicitly account-wide credentials.
// Existing services enforce current membership, roles, quotas and handshakes.
function accountTool(
  name: string,
  title: string,
  description: string,
  inputSchema: z.ZodRawShape,
  query: string,
  field: string,
): ToolDef {
  return {
    name,
    title,
    description,
    inputSchema,
    async handler(args, gql) {
      const variables = z.object(inputSchema).parse(args);
      const data = await gql(query, variables);
      return { content: [{ type: "text", text: JSON.stringify(data[field]) }] };
    },
  };
}

const id = () => z.string().min(1);
const organization = {
  organizationId: id().describe("Organization workspace ID"),
};
const pageFields = "id organizationId slug title checkIds branding";

export const OAUTH_TOOL_NAMES = [
  "list_down_checks",
  "get_check_evidence",
  "get_health_overview",
] as const;

export const accountTools: readonly ToolDef[] = [
  accountTool(
    "list_down_checks",
    "List current outages",
    "List checks currently DOWN across all your organizations, including outage start times and latest HTTP failure codes. Excludes late and paused checks. Use get_check_evidence with a returned ID for details.",
    {},
    `query { accountDownChecks { id name slug type since statusCode organization { id name slug } } }`,
    "accountDownChecks",
  ),
  accountTool(
    "get_check_evidence",
    "Get check evidence",
    "Inspect current status, expected behavior and up to 20 recent events for a check. Excludes destinations, ping credentials, IPs, operator text and raw errors. Verify whether the check has recovered before drawing conclusions.",
    { id: id().describe("Check ID from list_down_checks") },
    `query CheckEvidence($id: ID!) {
      checkEvidence(id: $id) {
        id type status lastEventAt nextExpectedAt intervalSeconds periodSeconds
        graceSeconds timeoutMs expectedStatus
        events { timestamp status responseTimeMs statusCode }
      }
    }`,
    "checkEvidence",
  ),
  accountTool(
    "get_health_overview",
    "Get Health overview",
    "Summarize uptime, outage counts, the longest outage, broken time per organization and the checks that currently need fixing, across all organizations you can access, for the last day, week, month or quarter.",
    {
      range: z.enum(["DAY", "WEEK", "MONTH", "QUARTER"]).default("WEEK"),
      timeZone: z.string().max(64).optional(),
    },
    `query HealthOverview($range: OverviewRange!, $timeZone: String) {
      healthOverview(range: $range, timeZone: $timeZone) {
        rangeStart rangeEnd organizationCount checkCount
        summary {
          uptimePercent brokenSeconds outageCount ongoingCount medianOutageSeconds
          longestOutage { check { id name organization { name } } brokenSeconds longestOutageSeconds }
        }
        byOrganization { organization { id name slug } brokenSeconds outageCount }
        needsFixing { check { id name slug type organization { id name slug } } state since downAt reason }
      }
    }`,
    "healthOverview",
  ),
  accountTool(
    "get_account",
    "Get account",
    "Get the account identity and all currently accessible organization workspaces.",
    {},
    `query { me { id email hasPassword googleLinked organizations { id name slug role plan pingKey } } }`,
    "me",
  ),
  accountTool(
    "get_subscription",
    "Get subscription",
    "Get the account subscription, plan and aggregate organization/check usage.",
    {},
    `query { mySubscription { plan status maxChecks checkCount organizationCount } }`,
    "mySubscription",
  ),
  accountTool(
    "get_organization_check_allowance",
    "Get organization check allowance",
    "Get the organization creator account's shared check allowance, without creator identity.",
    organization,
    `query($organizationId:ID!){ organizationCheckAllowance(organizationId:$organizationId){used limit remaining} }`,
    "organizationCheckAllowance",
  ),
  accountTool(
    "move_check",
    "Move check",
    "Move a check to another organization workspace you can access. Existing per-check channel exclusions are reset.",
    { checkId: id(), destinationOrganizationId: id() },
    `mutation($checkId:ID!,$destinationOrganizationId:ID!){moveCheck(checkId:$checkId,destinationOrganizationId:$destinationOrganizationId){id organizationId name}}`,
    "moveCheck",
  ),
  accountTool(
    "list_status_pages",
    "List status pages",
    "List public status-page configurations in an organization workspace.",
    organization,
    `query($organizationId:ID!){statusPages(organizationId:$organizationId){${pageFields}}}`,
    "statusPages",
  ),
  accountTool(
    "create_status_page",
    "Create status page",
    "Create a public status page using checks from the same organization.",
    {
      ...organization,
      slug: z.string().min(1),
      title: z.string().min(1),
      checkIds: z.array(id()),
      brandingJson: z.string().optional(),
    },
    `mutation($organizationId:ID!,$slug:String!,$title:String!,$checkIds:[ID!]!,$brandingJson:String){createStatusPage(organizationId:$organizationId,slug:$slug,title:$title,checkIds:$checkIds,brandingJson:$brandingJson){${pageFields}}}`,
    "createStatusPage",
  ),
  accountTool(
    "update_status_page",
    "Update status page",
    "Update a public status page's title, selected checks or branding.",
    {
      id: id(),
      title: z.string().optional(),
      checkIds: z.array(id()).optional(),
      brandingJson: z.string().optional(),
    },
    `mutation($id:ID!,$title:String,$checkIds:[ID!],$brandingJson:String){updateStatusPage(id:$id,title:$title,checkIds:$checkIds,brandingJson:$brandingJson){${pageFields}}}`,
    "updateStatusPage",
  ),
  accountTool(
    "delete_status_page",
    "Delete status page",
    "Permanently delete a public status page.",
    { id: id() },
    `mutation($id:ID!){deleteStatusPage(id:$id)}`,
    "deleteStatusPage",
  ),
  accountTool(
    "list_invites",
    "List invitations",
    "List pending organization invitations. Acceptance secrets are omitted.",
    organization,
    `query($organizationId:ID!){organizationInvites(organizationId:$organizationId){id email role expiresAt}}`,
    "organizationInvites",
  ),
  accountTool(
    "preview_invite",
    "Preview invitation",
    "Inspect an invitation using its acceptance token before accepting it.",
    { token: id() },
    `query($token:String!){invitePreview(token:$token){maskedEmail organizationName status}}`,
    "invitePreview",
  ),
  accountTool(
    "accept_invite",
    "Accept invitation",
    "Accept an organization invitation for this account using the supplied invitation token.",
    { token: id() },
    `mutation($token:String!){acceptInvite(token:$token){id userId email role}}`,
    "acceptInvite",
  ),
  accountTool(
    "get_telegram_bot",
    "Get Telegram bot",
    "Get the managed Telegram bot username and availability to begin the normal Telegram handshake.",
    {},
    `query{managedTelegramBot{available username}}`,
    "managedTelegramBot",
  ),
  accountTool(
    "preview_telegram_connection",
    "Preview Telegram connection",
    "Inspect a Telegram handshake token obtained through the managed bot.",
    { token: id() },
    `query($token:String!){telegramConnectionPreview(token:$token){chatId chatType chatTitle messageThreadId expiresAt}}`,
    "telegramConnectionPreview",
  ),
  accountTool(
    "connect_telegram_channel",
    "Connect Telegram channel",
    "Connect Telegram to an organization using a valid managed-bot handshake token. Does not bypass Telegram verification.",
    { ...organization, token: id() },
    `mutation($organizationId:ID!,$token:String!){connectTelegramChannel(organizationId:$organizationId,token:$token){id type enabled organizationId}}`,
    "connectTelegramChannel",
  ),
  accountTool(
    "create_billing_checkout",
    "Create billing checkout link",
    "Create a hosted Stripe checkout link for SIGNAL or FLEET. The user must open the returned URL and complete checkout.",
    {
      plan: z.enum(["SIGNAL", "FLEET"]),
      interval: z.enum(["month", "year"]).optional(),
    },
    `mutation($plan:String!,$interval:String){createBillingCheckout(plan:$plan,interval:$interval){url}}`,
    "createBillingCheckout",
  ),
  accountTool(
    "create_billing_portal",
    "Create billing portal link",
    "Create a hosted billing portal link for this account. The user opens the URL to manage payment methods or their subscription.",
    {},
    `mutation{createBillingPortal{url}}`,
    "createBillingPortal",
  ),
];
