import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  LegalDocument,
  type LegalSection,
} from "@/components/marketing/legal-document";
import { SITE } from "@/lib/site";

const UPDATED = "December 18, 2026";
const TITLE = "Connect Claude and ChatGPT";
const SUMMARY =
  "Ask Claude or ChatGPT what is down, why a check is failing and how uptime looked, using live data from every SystemVitals organization you belong to. The connector is read-only: it cannot change monitoring and never sees check URLs, secrets or runbooks.";

export const metadata: Metadata = {
  title: TITLE,
  description: SUMMARY,
  alternates: { canonical: "/connectors" },
  openGraph: {
    type: "website",
    siteName: SITE.name,
    locale: "en_US",
    url: "/connectors",
    title: `${TITLE} · ${SITE.name}`,
    description: SUMMARY,
  },
  robots: { index: true, follow: true },
};

const TOOLS = [
  {
    name: "list_down_checks",
    title: "List current outages",
    text: "checks that are down right now across your organizations, when each outage started and the latest HTTP failure code.",
  },
  {
    name: "get_check_evidence",
    title: "Get check evidence",
    text: "one check's current status, its expected schedule or response, and up to 20 recent events.",
  },
  {
    name: "get_health_overview",
    title: "Get health overview",
    text: "uptime, outage counts, the longest outage, downtime per organization and the checks that need fixing, for the last day, week, month or quarter.",
  },
];

const EXAMPLES = [
  "What's down right now across my organizations?",
  "Why is the payments API check failing? Show me its recent events.",
  "How was our uptime this week, and which organization had the most downtime?",
  "Summarize last month's outages for a status update.",
];

function ConnectorUrl({ url }: { url: string }) {
  return (
    <div className="rounded-xl border border-border bg-muted/40 p-4">
      <p className="text-sm font-semibold text-foreground">Connector URL</p>
      <code className="mt-1 block break-all font-mono text-sm text-foreground">{url}</code>
    </div>
  );
}

function sections(url: string): LegalSection[] {
  return [
    {
      id: "overview",
      title: "What it does",
      content: (
        <>
          <p>
            The SystemVitals connector lets Claude and ChatGPT read your monitoring: current
            outages, the evidence behind a failing check, and uptime history. You sign in with
            your SystemVitals account and approve access once; no API token is needed.
          </p>
          <ConnectorUrl url={url} />
        </>
      ),
    },
    {
      id: "claude",
      title: "Connect Claude",
      content: (
        <ul>
          <li>
            In Claude, open <strong>Settings → Connectors</strong> and select{" "}
            <strong>Add custom connector</strong>, then paste the connector URL. If SystemVitals
            appears in the connector directory, you can select <strong>Connect</strong> there
            instead.
          </li>
          <li>
            Sign in to SystemVitals and approve read-only access. The connector then works in
            Claude on the web, desktop and mobile.
          </li>
        </ul>
      ),
    },
    {
      id: "chatgpt",
      title: "Connect ChatGPT",
      content: (
        <ul>
          <li>
            In ChatGPT, open <strong>Plugins → Add → Add custom MCP server</strong>, paste the
            connector URL and keep OAuth authentication.
          </li>
          <li>
            Sign in to SystemVitals and approve read-only access. Custom MCP servers depend on
            your ChatGPT plan and workspace settings.
          </li>
        </ul>
      ),
    },
    {
      id: "tools",
      title: "Tools",
      content: (
        <>
          <p>Every tool is read-only.</p>
          <ul>
            {TOOLS.map((tool) => (
              <li key={tool.name}>
                <code>{tool.name}</code> — <strong>{tool.title}</strong>: {tool.text}
              </li>
            ))}
          </ul>
          <p>
            The connector also offers an <strong>Investigate current outages</strong> prompt that
            reviews failures across your organizations without changing monitoring.
          </p>
        </>
      ),
    },
    {
      id: "examples",
      title: "Example prompts",
      content: (
        <ul>
          {EXAMPLES.map((example) => (
            <li key={example}>“{example}”</li>
          ))}
        </ul>
      ),
    },
    {
      id: "access",
      title: "Permissions and data",
      content: (
        <ul>
          <li>
            The connector asks for one scope, <code>health:read</code>. It reads organization and
            check names, check types, status, events, outage times and HTTP status codes for the
            organizations you belong to.
          </li>
          <li>
            It never sees check URLs or targets, ping keys, secrets, IP addresses, runbooks or raw
            error text, and it cannot create, change or delete anything.
          </li>
          <li>
            Access follows your current memberships: when you leave an organization, the
            connector stops seeing it.
          </li>
          <li>
            Access tokens last one hour and Claude or ChatGPT renews them automatically. Access
            that goes unused for 30 days expires.
          </li>
          <li>
            Revoke access at any time under <strong>Account → Connected apps</strong>. Our{" "}
            <Link href="/privacy">Privacy Policy</Link> explains how data is handled.
          </li>
        </ul>
      ),
    },
    {
      id: "requirements",
      title: "Requirements",
      content: (
        <ul>
          <li>
            A SystemVitals account that belongs to at least one organization. Every plan works,
            including the free Solo plan.
          </li>
          <li>A Claude or ChatGPT plan that supports connectors.</li>
        </ul>
      ),
    },
    {
      id: "troubleshooting",
      title: "Troubleshooting",
      content: (
        <ul>
          <li>
            Approve access in the same browser that started the connection. If the approval page
            says the request expired, start connecting again.
          </li>
          <li>
            If Claude or ChatGPT asks you to sign in again, your access was revoked or expired.
            Reconnect to grant it again.
          </li>
        </ul>
      ),
    },
  ];
}

export default function ConnectorsPage() {
  const url = process.env.NEXT_PUBLIC_MCP_URL;
  if (!url) notFound();
  return (
    <LegalDocument
      eyebrow="Claude and ChatGPT"
      title={TITLE}
      summary={SUMMARY}
      dateLabel="Updated"
      effectiveDate={UPDATED}
      questionsHeading="Questions about the connector?"
      sections={sections(url)}
    />
  );
}
