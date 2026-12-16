"use client";

import { useState } from "react";
import { Activity, CheckCircle2, CircleAlert, Play, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";

const checks = [
  ["Checkout API", "HTTP"],
  ["Nightly backup", "Heartbeat"],
  ["PostgreSQL", "TCP"],
];

// Three heartbeat complexes with a little variation in the baseline.
const pulse =
  "M0 62 H32 q5 0 10 -5 t10 0 t9 5 h12 l5 9 8 -55 10 86 8 -53 6 13 h14 q7 -2 12 -9 t16 0 t14 9 h49 q6 0 10 -5 t11 0 t10 5 h9 l5 8 8 -55 10 88 8 -54 6 13 h15 q7 -2 12 -9 t16 0 t15 9 H384";
const lastBeat = "q6 0 10 -5 t11 0 t10 5 h9 l5 8 8 -55 10 87 8 -53 6 13 h15 q7 -2 12 -9 t16 0 t15 9 H548";

export function MonitorDemo() {
  const [state, setState] = useState<"initial" | "down" | "recovered">("initial");
  const down = state === "down";
  const trace = pulse + (down ? " H548" : lastBeat);
  return (
    <figure
      aria-label="Interactive monitoring demo"
      className="min-w-0 overflow-hidden rounded-[1.35rem] bg-[#102830] text-white shadow-[0_26px_55px_-20px_#123d415e,0_4px_8px_#123d4114] ring-1 ring-black/5"
    >
      <figcaption className="flex items-center justify-between gap-3 px-5 pt-5 pb-3 sm:px-7 sm:pt-6">
        <span className="flex items-center gap-2 text-sm font-medium text-slate-200">
          <Activity className="size-5 text-teal-300" aria-hidden /> Production
        </span>
        <span className="font-mono text-[11px] tracking-widest text-slate-300 uppercase">
          Interactive demo
        </span>
      </figcaption>
      <div
        className={cn(
          "flex items-center gap-2 px-5 font-heading text-xl font-bold tracking-tight sm:px-7 sm:text-2xl",
          down ? "text-rose-300" : "text-emerald-300",
        )}
        role="status"
      >
        {down ? <CircleAlert aria-hidden /> : <CheckCircle2 aria-hidden />}
        {down
          ? "1 check down"
          : state === "recovered"
            ? "Checkout API recovered"
            : "All systems operational"}
      </div>
      <div className="sv-scope mt-4 border-y border-white/5">
        <svg
          viewBox="0 0 570 120"
          preserveAspectRatio="none"
          aria-hidden
          className={cn("h-24 w-full sm:h-32", down ? "text-rose-400" : "text-emerald-300")}
        >
          <g stroke="currentColor" fill="none" strokeLinejoin="round" strokeLinecap="round">
            <path d={trace} strokeWidth="8" opacity=".15" className="blur-sm" />
            <path d={trace} strokeWidth="2.5" />
            <path
              d={trace}
              stroke="white"
              strokeWidth="2.5"
              pathLength="100"
              className="sv-trace motion-reduce:hidden"
            />
          </g>
          <circle cx="548" cy="62" r="11" fill="currentColor" opacity=".2" />
          <circle cx="548" cy="62" r="4" fill="currentColor" />
        </svg>
      </div>
      <ul className="divide-y divide-white/10 px-5 py-2 sm:px-7">
        {checks.map(([name, type], index) => {
          const failed = index === 0 && down;
          return (
            <li
              key={name}
              className="grid grid-cols-[1.3fr_1fr_3.5rem] items-center gap-3 py-3 text-sm sm:grid-cols-[1.2fr_1fr_4rem] sm:gap-5"
            >
              <span className="font-medium">
                {name}{" "}
                <span className="ml-1 hidden font-mono text-[10px] text-slate-300 xl:inline">{type}</span>
              </span>
              <span aria-hidden className="flex gap-[3px]">
                {Array.from({ length: 28 }, (_, i) => (
                  <span
                    key={i}
                    className={cn(
                      "h-4 flex-1 rounded-[1px] bg-emerald-300/80 max-sm:nth-[-n+10]:hidden",
                      index === 0 &&
                        ((failed && i > 23) || (state === "recovered" && i > 20 && i < 25)) &&
                        "bg-rose-400",
                    )}
                  />
                ))}
              </span>
              <span
                className={cn(
                  "flex items-center justify-end gap-1.5 font-medium",
                  failed ? "text-rose-300" : "text-emerald-300",
                )}
              >
                <span className="size-1.5 rounded-full bg-current" /> {failed ? "Down" : "Up"}
              </span>
            </li>
          );
        })}
      </ul>
      {down && (
        <p className="mx-5 mb-4 rounded-lg bg-white/5 px-3 py-2.5 text-sm text-slate-200 sm:mx-7">
          <span className="font-semibold text-teal-300">Example AI response · </span>
          Checkout returned HTTP 503 instead of 200. Check recent deployments and upstream health.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-black/10 px-5 py-3.5 sm:px-7">
        <span className="text-xs text-slate-300">
          {down
            ? "HTTP 503 · Alert sent"
            : state === "recovered"
              ? "HTTP 200 · Recovery sent"
              : "Last 24 hours"}
        </span>
        <button
          type="button"
          onClick={() => setState(down ? "recovered" : "down")}
          className="flex items-center gap-2 rounded-lg border border-white/25 bg-white/5 px-3 py-2 text-xs font-semibold transition-colors hover:bg-white/15 focus-visible:outline-white"
        >
          {down ? <RotateCcw className="size-3" aria-hidden /> : <Play className="size-3" aria-hidden />}
          {down ? "Restore service" : "Simulate outage"}
        </button>
      </div>
    </figure>
  );
}
