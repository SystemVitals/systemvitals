"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { safeNext } from "@/lib/safe-next";

/**
 * Link between /login and /signup that keeps a safe `?next=` so the
 * destination (e.g. OAuth consent) survives switching forms. Must render
 * inside a Suspense boundary (useSearchParams).
 */
export function NextLink({
  href,
  ...props
}: Omit<React.ComponentProps<typeof Link>, "href"> & { href: string }) {
  const next = safeNext(useSearchParams().get("next"));
  const target =
    next === "/dashboard" ? href : `${href}?next=${encodeURIComponent(next)}`;
  return <Link href={target} {...props} />;
}
