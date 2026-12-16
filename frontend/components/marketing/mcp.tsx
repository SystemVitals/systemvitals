import { ArrowUpRight, Terminal } from "lucide-react";
import Link from "next/link";

export function Mcp() {
  return (
    <section id="mcp" className="border-b bg-background">
      <div className="mx-auto grid max-w-[1240px] items-center gap-10 px-5 py-16 sm:px-8 lg:grid-cols-2 lg:gap-20 lg:py-20">
        <div>
          <p className="mb-4 font-mono text-xs font-semibold tracking-widest text-primary uppercase">
            AI agents · MCP
          </p>
          <h2 className="text-4xl leading-tight font-extrabold tracking-[-.045em]">
            Ask your agent what went wrong
          </h2>
          <p className="mt-4 max-w-lg leading-relaxed text-muted-foreground">
            Connect OpenAI Codex, Anthropic Claude Code, or Google Gemini CLI to SystemVitals. Ask what
            failed, review recent events, or update a check without leaving your terminal.
          </p>
          <div className="mt-6 flex flex-wrap gap-5 text-sm font-bold text-primary">
            <Link className="hover:underline" href="/agents">
              Connect an agent
            </Link>
            <a
              className="inline-flex items-center gap-1 hover:underline"
              href="https://github.com/SystemVitals/systemvitals/tree/main/integrations/mcp"
            >
              MCP setup guide <ArrowUpRight className="size-4" aria-hidden />
            </a>
          </div>
        </div>
        <div className="rounded-2xl bg-[#102830] p-6 text-sm text-slate-100 shadow-lg sm:p-8">
          <p className="mb-5 flex items-center gap-2 border-b border-white/15 pb-4 text-sm text-slate-300">
            <Terminal className="size-4" aria-hidden /> Example session
          </p>
          <div className="space-y-4 font-mono leading-relaxed">
            <p>
              <span className="text-emerald-300">&gt; </span>Which checks are down?
            </p>
            <p className="text-emerald-300">list_down_checks() → get_check_evidence()</p>
            <p>Checkout API has returned HTTP 503 for 4 minutes. The last successful response was at 09:12 UTC.</p>
            <p>
              <span className="text-emerald-300">&gt; </span>What should I check first?
            </p>
            <p>Check the application logs around 09:13 UTC for a restart or an unavailable dependency.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
