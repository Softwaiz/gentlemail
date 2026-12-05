import { env } from "cloudflare:workers";

/*
 * Simple fixed-window rate limits kept in D1 (rate_counts), for the public pages: one row per key and window, counted
 * up in one statement. Enough to stop a script hammering a subscribe form; Turnstile does the rest.
 */

/** Counts one more for `key` in the current window. True while the count is within `limit`. */
export async function hit(key: string, limit: number, windowMs: number): Promise<boolean> {
  const start = Math.floor(Date.now() / windowMs) * windowMs;
  const row = await env.DB.prepare(
    "INSERT INTO rate_counts (key, window_start, count) VALUES (?, ?, 1) ON CONFLICT (key, window_start) DO UPDATE SET count = count + 1 RETURNING count",
  )
    .bind(key, start)
    .first<{ count: number }>();
  return (row?.count ?? 1) <= limit;
}

/** Forgets windows older than two days (the longest window is a day). Hourly, from the cron. */
export const purgeRateCounts = () => env.DB.prepare("DELETE FROM rate_counts WHERE window_start < ?").bind(Date.now() - 2 * 86_400_000).run();
