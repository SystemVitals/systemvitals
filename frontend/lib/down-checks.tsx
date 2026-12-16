"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useQuery } from "@apollo/client/react";
import { ACCOUNT_DOWN_CHECKS } from "./queries";
import { CHECK_POLL_INTERVAL_MS } from "./polling";
import { usePollWhenVisible } from "./use-poll-when-visible";

export interface DownCheck {
  id: string;
  name: string;
  slug: string;
  type: "HEARTBEAT" | "HTTP" | "TCP";
  statusCode: number | null;
  since: string | null;
  organization: { id: string; name: string; slug: string };
}

export function failureLabel(check: Pick<DownCheck, "type" | "statusCode">) {
  if (check.type === "HEARTBEAT") return "Missed heartbeat";
  if (check.type === "TCP") return "TCP probe failed";
  return check.statusCode != null ? `HTTP ${check.statusCode}` : "HTTP probe failed";
}

interface Snapshot {
  checks?: DownCheck[];
  counts: Map<string, number>;
  unavailable: boolean;
  retry?: () => void;
}

const Context = createContext<Snapshot>({ counts: new Map(), unavailable: false });

export function useDownChecks() {
  return useContext(Context);
}

// Keep the original Next.js icon links in place. A temporary last icon wins
// while there are outages and is removed when this account leaves the screen.
function useOutageIcon(count: number) {
  const pathname = usePathname();
  const label = count > 99 ? "99+" : String(count);
  useEffect(() => {
    if (label === "0") return;
    const wide = label.length > 1;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">
      <rect x="0" y="5" width="27" height="27" rx="6" fill="#006d69"/>
      <path d="M2 22h3l2-6 3 12 2-6h12" stroke="white" stroke-width="2.5" stroke-linejoin="round" fill="none"/>
      <rect x="${wide ? 3 : 10}" width="${wide ? 29 : 22}" height="22" rx="${wide ? 7 : 11}" fill="#c7223b" stroke="white"/>
      <text x="${wide ? 17.5 : 21}" y="${label.length > 2 ? 16 : 18}" text-anchor="middle" font-family="Arial,sans-serif" font-size="${label.length > 2 ? 14 : 20}" font-weight="bold" fill="white">${label}</text>
    </svg>`;
    const link = document.createElement("link");
    link.rel = "icon";
    link.type = "image/svg+xml";
    link.setAttribute("sizes", "any");
    link.href = "data:image/svg+xml," + encodeURIComponent(svg);
    document.head.appendChild(link);
    return () => link.remove();
  }, [pathname, label]);
}

// One poll shared by the tab icon, status menu and both workspace switchers. Never
// present a cached empty result as a successful refresh.
export function DownChecksProvider({ children }: { children: ReactNode }) {
  const query = useQuery<{ accountDownChecks: DownCheck[] }>(ACCOUNT_DOWN_CHECKS, {
    fetchPolicy: "no-cache",
    notifyOnNetworkStatusChange: false,
  });
  usePollWhenVisible(query, CHECK_POLL_INTERVAL_MS, 60_000);
  const checks = query.error ? undefined : query.data?.accountDownChecks;
  useOutageIcon(checks?.length ?? 0);
  const counts = new Map<string, number>();
  for (const { organization } of checks ?? []) {
    counts.set(organization.id, (counts.get(organization.id) ?? 0) + 1);
  }

  return (
    <Context.Provider
      value={{
        checks,
        counts,
        unavailable: !!query.error,
        retry: () => void query.refetch().catch(() => undefined),
      }}
    >
      {children}
    </Context.Provider>
  );
}
