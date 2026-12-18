interface Window {
  count: number;
  resetAt: number;
}

/**
 * In-memory fixed-window rate limiter.
 *
 * Windows are kept in insertion order and a key is re-inserted when its window
 * restarts, so the map is ordered by expiry: each `take` prunes expired windows
 * from the front and the map only holds keys seen in the current window. As a
 * last resort against floods of distinct keys, the oldest windows are evicted
 * past `maxKeys`.
 */
export class FixedWindowLimiter {
  readonly #windows = new Map<string, Window>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
    private readonly maxKeys = 100_000,
  ) {}

  /** Counts one request for `key`; false when the key is over its limit. */
  take(key: string): boolean {
    const now = this.now();
    for (const [stored, window] of this.#windows) {
      if (window.resetAt > now) break;
      this.#windows.delete(stored);
    }
    const current = this.#windows.get(key);
    if (current) {
      if (current.count >= this.limit) return false;
      current.count += 1;
      return true;
    }
    while (this.#windows.size >= this.maxKeys) {
      const oldest = this.#windows.keys().next().value;
      if (oldest === undefined) break;
      this.#windows.delete(oldest);
    }
    this.#windows.set(key, { count: 1, resetAt: now + this.windowMs });
    return true;
  }

  /** True when `key` is over its limit in the current window; counts nothing. */
  blocked(key: string): boolean {
    const current = this.#windows.get(key);
    return current !== undefined && current.resetAt > this.now() && current.count >= this.limit;
  }

  /** Number of keys with a live window. */
  get size(): number {
    return this.#windows.size;
  }
}
