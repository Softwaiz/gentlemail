import { env } from "cloudflare:workers";
import { normalizeEmail } from "@/lib/lists";
import { chunks } from "@/lib/util";
import { likeText, rows } from "../rows";

/*
 * The do-not-send list (PRD 16, phase 0): addresses nothing is sent to, on any list, by any campaign or confirmation
 * email. Read before every send. Writes are in mutation.ts. The campaign engine leaves these addresses out in its own
 * query of who receives (lib/campaigns/recipients.ts).
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

export type DoNotSendReason = "bounce" | "complaint" | "manual";
export type DoNotSendRow = { email: string; reason: DoNotSendReason; detail: string; created_at: number };
type Page = { size: number; offset: number };

/** The addresses matching a search: a WHERE and its binds. */
function matching(q: string): { where: string; binds: string[] } {
  if (!q) return { where: "", binds: [] };
  return { where: "WHERE email LIKE ? ESCAPE '\\'", binds: [`%${likeText(q.toLowerCase())}%`] };
}

export class DoNotSendQuery {
  /** A page of the addresses that match a search ("" for all), newest first. */
  static async list(q: string, { size, offset }: Page): Promise<DoNotSendRow[]> {
    const { where, binds } = matching(q);
    return rows<DoNotSendRow>(
      env.DB.prepare(`SELECT email, reason, detail, created_at FROM do_not_send ${where} ORDER BY created_at DESC, email LIMIT ? OFFSET ?`).bind(...binds, size, offset),
    );
  }

  /** How many addresses match a search ("" for all). */
  static async count(q = ""): Promise<number> {
    const { where, binds } = matching(q);
    const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM do_not_send ${where}`).bind(...binds).first<{ n: number }>();
    return row!.n;
  }

  /** Which of these addresses (any number) are on the list, in lowercase. */
  static async among(emails: string[]): Promise<Set<string>> {
    const found = new Set<string>();
    for (const part of chunks([...new Set(emails.map(normalizeEmail))])) {
      const statement = env.DB.prepare(`SELECT email FROM do_not_send WHERE email IN (${part.map(() => "?").join(", ")})`).bind(...part);
      for (const r of await rows<{ email: string }>(statement)) found.add(normalizeEmail(r.email));
    }
    return found;
  }

  static async has(email: string): Promise<boolean> {
    return (await DoNotSendQuery.among([email])).size > 0;
  }
}
