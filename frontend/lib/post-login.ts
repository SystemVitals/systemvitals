import { safeNext } from "@/lib/safe-next";

const KEY = "sv_post_login_next";
/** Matches the 600 s pending authorization request lifetime. */
const MAX_AGE_MS = 600_000;

/**
 * Remembers where to land after a sign-in that loses the query string (the
 * Google round trip). Unsafe paths are never stored.
 */
export function rememberPostLoginPath(path: string): void {
  if (typeof window === "undefined") return;
  if (!isSafe(path)) return;
  try {
    window.sessionStorage.setItem(
      KEY,
      JSON.stringify({ path, savedAt: Date.now() }),
    );
  } catch {
    // storage unavailable: fall back to the default landing page
  }
}

/**
 * Returns the remembered path if it is safe and under 10 minutes old, and
 * always clears it. Malformed or legacy values yield null.
 */
export function takePostLoginPath(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const { path, savedAt } = parsed as { path?: unknown; savedAt?: unknown };
    if (typeof path !== "string" || typeof savedAt !== "number") return null;
    const age = Date.now() - savedAt;
    if (age < 0 || age > MAX_AGE_MS) return null;
    return isSafe(path) ? path : null;
  } catch {
    return null;
  }
}

function isSafe(path: string): boolean {
  return path !== "" && safeNext(path) === path;
}
