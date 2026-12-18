"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  CircleCheck,
  Copy,
  Layers,
  Plug,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { CopyField } from "@/components/app/copy-field";
import { ConnectAgentDialog } from "@/components/app/connect-agent-dialog";
import { PageHeader } from "@/components/app/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { type DownCheck, failureLabel, useDownChecks } from "@/lib/down-checks";
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import { agentPrompt, anonymousBrief, investigationGoals } from "@/lib/incident-brief";
import { cn } from "@/lib/utils";

const clients = [
  { value: "codex", name: "Codex", vendor: "OpenAI", setup: "TOML configuration" },
  { value: "claude-code", name: "Claude Code", vendor: "Anthropic", setup: "Terminal command" },
  { value: "gemini", name: "Gemini CLI", vendor: "Google", setup: "JSON settings" },
] as const;

function HostedConnector() {
  // Build-time public env; hidden when the hosted MCP endpoint isn't configured.
  const mcpUrl = process.env.NEXT_PUBLIC_MCP_URL;
  if (!mcpUrl) return null;
  return (
    <div className="space-y-3 rounded-xl border bg-card p-5 shadow-xs">
      <div>
        <p className="text-xs font-medium text-muted-foreground">Anthropic · OpenAI</p>
        <h3 className="mt-1 text-lg font-bold">Claude and ChatGPT</h3>
        <p className="text-sm text-muted-foreground">
          Connect with your SystemVitals sign-in. No token needed; you approve read-only access
          and can revoke it from your{" "}
          <Link className="font-semibold text-primary underline" href="/account#connected-apps">
            account
          </Link>
          .
        </p>
      </div>
      <CopyField value={mcpUrl} label="MCP URL" />
      <ul className="space-y-1 text-sm">
        <li>
          <strong>Claude:</strong> Settings → Connectors → Add custom connector, then paste the URL.
        </li>
        <li>
          <strong>ChatGPT:</strong> Plugins → Add → Add custom MCP server, paste the URL and keep
          OAuth authentication.
        </li>
      </ul>
      <p className="text-xs text-muted-foreground">
        Availability depends on your ChatGPT plan and workspace settings.
      </p>
    </div>
  );
}

function Connections() {
  return (
    <section id="connect" aria-labelledby="connect-heading" className="scroll-mt-24 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="connect-heading" className="flex items-center gap-2 text-xl font-bold">
          <Plug aria-hidden className="size-5 text-primary" /> Connect an agent
        </h2>
        <Link
          className="text-sm font-semibold text-primary hover:underline"
          href="/account#personal-access-tokens"
        >
          Manage access tokens
        </Link>
      </div>
      <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
        <a
          className="font-semibold text-primary underline underline-offset-2"
          href="https://github.com/SystemVitals/systemvitals/tree/main/integrations/mcp#install"
          target="_blank"
          rel="noreferrer"
        >
          Install the MCP server
        </a>{" "}
        where your agent runs. Choose a client to create a personal token and get its setup instructions.
        This token can manage all your organizations with your current permissions.
      </p>
      <HostedConnector />
      <div className="grid gap-3 md:grid-cols-3">
        {clients.map(({ value, name, vendor, setup }) => (
          <div key={value} className="rounded-xl border bg-card p-5 shadow-xs">
            <p className="text-xs font-medium text-muted-foreground">{vendor}</p>
            <h3 className="mt-1 text-lg font-bold">{name}</h3>
            <p className="mb-4 text-sm text-muted-foreground">{setup}</p>
            <ConnectAgentDialog scope="account" preferredClient={value} />
          </div>
        ))}
      </div>
      <a
        href="https://github.com/SystemVitals/systemvitals/tree/main/integrations/mcp#private-http-bridge"
        className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline"
      >
        Set up a read-only HTTP bridge <ArrowUpRight className="size-4" aria-hidden />
      </a>
    </section>
  );
}

function CopyPrompt({ text }: { text: string }) {
  const [status, setStatus] = useState<"ready" | "copied" | "manual">("ready");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("copied");
    } catch {
      setStatus("manual");
    }
  }
  return (
    <>
      <Textarea
        aria-label="Prompt preview"
        readOnly
        value={text}
        onFocus={(e) => e.target.select()}
        className="max-h-56 min-h-32 resize-y bg-background p-4 leading-relaxed"
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground" role="status">
          {status === "manual"
            ? "Select the preview and copy it manually."
            : status === "copied"
              ? "Paste into your AI client."
              : "Nothing is sent automatically."}
        </p>
        <Button onClick={copy}>
          {status === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
          {status === "copied" ? "Copied" : "Copy prompt"}
        </Button>
      </div>
    </>
  );
}

function Investigation({ checks, selected }: { checks: DownCheck[]; selected?: DownCheck }) {
  const [goal, setGoal] = useState<keyof typeof investigationGoals>("Diagnose");
  const [anonymous, setAnonymous] = useState(false);
  const instruction = investigationGoals[goal];
  const prompt = anonymous
    ? anonymousBrief(selected ? [selected] : checks, instruction)
    : agentPrompt(selected?.id, instruction);

  return (
    <div className="min-w-0 space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xl font-bold">
          <Sparkles className="size-5 text-primary" aria-hidden /> Investigate with AI
        </h2>
        {selected && (
          <Link
            href={`/${selected.organization.slug}/${selected.slug}`}
            className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline"
          >
            View check <ArrowUpRight className="size-4" aria-hidden />
          </Link>
        )}
      </div>
      <div
        className="flex flex-wrap gap-1 rounded-lg bg-muted p-1"
        role="group"
        aria-label="AI client access"
      >
        {["With MCP", "Without MCP"].map((label, index) => (
          <button
            type="button"
            key={label}
            aria-pressed={anonymous === !!index}
            onClick={() => setAnonymous(!!index)}
            className="flex-1 rounded-md px-2 py-2 text-sm font-semibold text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-xs"
          >
            {label}
          </button>
        ))}
      </div>
      <p className="flex items-start gap-2 text-sm leading-relaxed text-muted-foreground">
        <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
        {anonymous
          ? "Paste this snapshot into any AI chat. It leaves out names, IDs, URLs, and raw errors."
          : "Paste into a connected agent to fetch live evidence. The prompt asks for a read-only investigation."}
      </p>
      <div role="group" aria-label="Investigation goal" className="flex flex-wrap gap-2">
        {(Object.keys(investigationGoals) as (keyof typeof investigationGoals)[]).map((label) => (
          <Button
            key={label}
            size="sm"
            variant={goal === label ? "secondary" : "outline"}
            aria-pressed={goal === label}
            className="aria-pressed:border-primary/30 aria-pressed:bg-accent aria-pressed:text-primary"
            onClick={() => setGoal(label)}
          >
            {label}
          </Button>
        ))}
      </div>
      {anonymous && !checks.length ? (
        <p role="status" className="text-sm text-muted-foreground">
          No active outages to include in a snapshot.
        </p>
      ) : (
        <CopyPrompt text={prompt} key={prompt} />
      )}
    </div>
  );
}

function IncidentWorkspace() {
  const { checks, unavailable, retry } = useDownChecks();
  const id = useSearchParams().get("check");
  // Match against the live membership-scoped result, never insert raw URL input into prompts.
  const selected = checks?.find((check) => check.id === id);
  if (unavailable)
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-5"
      >
        Outage data unavailable.{" "}
        <Button variant="outline" onClick={retry}>
          Retry
        </Button>
      </div>
    );
  if (!checks) return <Skeleton className="h-80" aria-label="Checking outages" />;
  return (
    <div className="grid overflow-hidden rounded-2xl border bg-card shadow-xs md:grid-cols-[minmax(16rem,34%)_1fr]">
      <nav aria-label="Investigation scope" className="min-w-0 bg-[#102830] p-3 text-white sm:p-4">
        <p className="px-3 pb-3 pt-2 font-mono text-[11px] font-semibold uppercase tracking-widest text-teal-200">
          Across all organizations
        </p>
        <Link
          href="/agents"
          scroll={false}
          aria-current={!id ? "page" : undefined}
          className="flex items-center gap-2 rounded-lg p-3 text-sm font-semibold hover:bg-white/10 aria-[current]:bg-white/15"
        >
          <Layers className="size-4" aria-hidden /> All down checks
          <span
            className={cn(
              "ml-auto rounded-md px-2 py-0.5",
              checks.length ? "bg-rose-200 text-rose-950" : "bg-emerald-200 text-emerald-950",
            )}
          >
            {checks.length}
          </span>
        </Link>
        {checks.length === 0 && (
          <p className="flex items-center gap-2 p-3 text-sm text-emerald-300">
            <CircleCheck className="size-4" aria-hidden /> No checks down
          </p>
        )}
        <ul className="mt-2 max-h-44 space-y-1 overflow-y-auto md:max-h-80">
          {checks.map((check) => (
            <li key={check.id}>
              <Link
                scroll={false}
                href={`/agents?check=${encodeURIComponent(check.id)}`}
                aria-current={selected === check ? "page" : undefined}
                className="block rounded-lg p-3 text-sm hover:bg-white/10 aria-[current]:bg-white/15"
              >
                <p className="truncate font-bold" title={check.name}>
                  {check.name}
                </p>
                <p className="truncate text-xs text-slate-300">{check.organization.name}</p>
                <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs font-medium text-rose-200">
                  <CircleAlert className="size-3.5" aria-hidden /> {failureLabel(check)}
                  {check.since && (
                    <span title={formatDateTime(check.since)}>· {formatRelativeTime(check.since)}</span>
                  )}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {id && !selected ? (
        <div className="space-y-3 p-6" role="status">
          <h2 className="text-xl font-bold">This check is no longer in the outage list</h2>
          <p className="text-sm text-muted-foreground">
            It may have recovered or your access may have changed.
          </p>
          <Link href="/agents" className="text-sm font-semibold text-primary underline">
            Review current outages
          </Link>
        </div>
      ) : (
        <Investigation checks={checks} selected={selected} />
      )}
    </div>
  );
}

export default function AgentsPage() {
  return (
    <div className="space-y-7">
      <PageHeader
        title="AI agents"
        description="Prepare an investigation for your AI client or connect a new agent."
      />
      <Suspense fallback={<Skeleton className="h-80" />}>
        <IncidentWorkspace />
      </Suspense>
      <Connections />
    </div>
  );
}
