"use client";
import { useEffect } from "react";

interface Pollable {
  startPolling: (intervalMs: number) => void;
  stopPolling: () => void;
  refetch?: () => Promise<unknown>;
}

/**
 * Poll in the foreground. By default hidden tabs stop polling. Only callers
 * with a background indicator should supply a slower hidden interval.
 *
 * Apollo keeps polling a backgrounded tab, which means every open dashboard
 * goes on hitting the API indefinitely. Driving start/stop from
 * `visibilitychange` keeps a hidden tab quiet, and the refetch on becoming
 * visible again means the user never reads a stale value on return.
 */
export function usePollWhenVisible(query: Pollable, intervalMs: number, hiddenIntervalMs?: number): void {
  const { startPolling, stopPolling, refetch } = query;

  useEffect(() => {
    const sync = (event?: Event) => {
      if (document.visibilityState === "visible") {
        if (event) void refetch?.().catch(() => undefined);
        startPolling(intervalMs);
      } else if (hiddenIntervalMs) startPolling(hiddenIntervalMs);
      else stopPolling();
    };

    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      stopPolling();
    };
  }, [startPolling, stopPolling, refetch, intervalMs, hiddenIntervalMs]);
}
