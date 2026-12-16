import Link from "next/link";
import { ArrowDown, ArrowRight, Check } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { MonitorDemo } from "./monitor-demo";

export function Hero() {
  return (
    <section className="relative isolate overflow-hidden">
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_85%_65%,#dbf7ef,transparent_57%)]"
      />
      <div
        aria-hidden
        className="sv-grid absolute inset-0 -z-10 mask-[linear-gradient(110deg,transparent_30%,black)]"
      />
      <div className="mx-auto grid max-w-[1240px] items-center gap-12 px-5 pt-14 pb-16 sm:px-8 sm:py-20 lg:grid-cols-[1fr_1.04fr] lg:gap-10 lg:py-28">
        <div>
          <p className="flex items-center gap-2.5 font-mono text-xs font-semibold tracking-[.11em] text-primary uppercase">
            <span className="size-2 rounded-full bg-emerald-500 ring-4 ring-emerald-100" />
            Website, API &amp; cron monitoring
          </p>
          <h1 className="mt-6 text-[clamp(2rem,9vw,4.5rem)] leading-[1.07] font-extrabold tracking-[-.051em] lg:text-[clamp(3rem,4.9vw,3.9375rem)]">
            Catch outages.
            <br /> <span className="text-primary">Investigate with AI.</span>
          </h1>
          <p className="mt-6 max-w-[28rem] text-lg leading-relaxed text-pretty text-muted-foreground">
            Get alerts when your website, API, or cron job fails. Ask Codex, Claude, or Gemini what
            happened and what to check next.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/signup"
              className={buttonVariants({
                size: "lg",
                className: "text-base font-semibold max-[360px]:px-3",
              })}
            >
              Start free <ArrowRight aria-hidden />
            </Link>
            <Link
              href="/#mcp"
              className={buttonVariants({
                variant: "outline",
                size: "lg",
                className: "border-input! text-base max-[360px]:px-3",
              })}
            >
              See AI tools <ArrowDown aria-hidden />
            </Link>
          </div>
          <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
            <Check className="size-4 text-primary" aria-hidden /> 5 free checks · No credit card required
          </p>
        </div>
        <MonitorDemo />
      </div>
    </section>
  );
}
