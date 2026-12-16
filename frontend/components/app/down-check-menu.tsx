"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronDown, CircleAlert, CircleCheck, Sparkles, TriangleAlert } from "lucide-react";
import { failureLabel, useDownChecks } from "@/lib/down-checks";
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";

export function DownCheckMenu() {
  const [open, setOpen] = useState(false);
  const { checks, unavailable, retry } = useDownChecks();
  const count = checks?.length ?? 0;
  const label = unavailable
    ? "Status unavailable"
    : !checks
      ? "Checking…"
      : count === 0
        ? "No checks down"
        : `${count} ${count === 1 ? "check" : "checks"} down`;
  const Icon = unavailable ? TriangleAlert : count ? CircleAlert : CircleCheck;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <span className="sr-only" role="status">
        {label}
      </span>
      <PopoverTrigger
        aria-label={label}
        className={cn(
          "inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-sm font-semibold transition-colors sm:px-3",
          count
            ? "bg-destructive text-white hover:bg-destructive/90"
            : unavailable
              ? "bg-warning/10 text-warning"
              : "text-muted-foreground hover:bg-muted",
        )}
      >
        {checks || unavailable ? (
          <Icon className={cn("size-4", checks && !count && "text-success")} aria-hidden />
        ) : null}
        <span className="hidden sm:inline">{label}</span>
        <span className="sm:hidden">
          {count ? `${count} down` : unavailable ? "Unknown" : checks ? "0 down" : "…"}
        </span>
        <ChevronDown className="hidden size-4 min-[380px]:block" aria-hidden />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={10}
        className="max-h-[min(75dvh,var(--available-height))] w-[min(23rem,calc(100vw-2rem))] gap-0 overflow-hidden rounded-xl p-0 shadow-xl"
      >
        <PopoverTitle className="border-b px-4 py-3 text-base font-bold">
          Down across all organizations
        </PopoverTitle>
        {count ? (
          <ul className="divide-y overflow-y-auto">
            {checks?.map(({ id, name, slug, organization, since, type, statusCode }) => (
              <li key={id}>
                <Link
                  href={`/${organization.slug}/${slug}`}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-3 p-4 hover:bg-muted focus-visible:outline-offset-[-2px]"
                >
                  <CircleAlert className="size-5 shrink-0 text-destructive" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold" title={name}>
                      {name}
                    </p>
                    <p className="truncate text-xs text-muted-foreground" title={organization.name}>
                      {organization.name}
                    </p>
                  </div>
                  <span
                    className="shrink-0 text-right text-xs font-semibold text-destructive"
                    title={since ? formatDateTime(since) : undefined}
                  >
                    <span className="block">{failureLabel({ type, statusCode })}</span>
                    {since && (
                      <span className="font-normal text-muted-foreground">
                        {formatRelativeTime(since)}
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex items-center justify-between gap-2 p-4 text-muted-foreground">
            {label}
            {unavailable && (
              <Button variant="outline" size="sm" onClick={retry}>
                Retry
              </Button>
            )}
          </div>
        )}
        {count > 0 && (
          <Link
            href="/agents"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 border-t bg-accent px-4 py-3 font-semibold text-primary hover:underline"
          >
            <Sparkles className="size-4" aria-hidden /> Investigate with AI
          </Link>
        )}
        <Link
          href="/overview"
          onClick={() => setOpen(false)}
          className="flex items-center justify-between border-t bg-background px-4 py-3 font-semibold text-primary hover:bg-muted focus-visible:outline-offset-[-2px]"
        >
          View outage history <ArrowRight className="size-4" aria-hidden />
        </Link>
      </PopoverContent>
    </Popover>
  );
}
