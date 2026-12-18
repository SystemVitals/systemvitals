import { safeNext } from "@/lib/safe-next";

const KEY = "sv_post_login_next";

/**
 * Remembers where to land after a sign-in that loses the query string (the
 * Google round trip). Unsafe paths are never stored.
 */
export function rememberPostLoginPath(path: string): void {
  if (typeof window === "undefined") return;
  if (!isSafe(path)) return;
  try {
    window.sessionStorage.setItem(KEY, path);
  } catch {
    // storage unavailable: fall back to the default landing page
  }
}

/** Returns the remembered path if still safe, and always clears it. */
export function takePostLoginPath(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    return raw && isSafe(raw) ? raw : null;
  } catch {
    return null;
  }
}

function isSafe(path: string): boolean {
  return path !== "" && safeNext(path) === path;
}
