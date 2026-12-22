import { env } from "cloudflare:workers";
import { normalizeEmail } from "@/lib/lists";
import { now } from "@/lib/util";
import type { DoNotSendReason } from "./query";

/*
 * Changes to the do-not-send list: by admins, and by the bounces and complaints SES reports. Reads are in query.ts.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

export class DoNotSendMutation {
  /** Puts an address on the list; a later reason doesn't replace the first one. */
  static async add(email: string, reason: DoNotSendReason, detail = ""): Promise<void> {
    await env.DB.prepare("INSERT INTO do_not_send (email, reason, detail, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO NOTHING")
      .bind(normalizeEmail(email), reason, detail.slice(0, 500), now())
      .run();
  }

  static async remove(email: string): Promise<void> {
    await env.DB.prepare("DELETE FROM do_not_send WHERE email = ?").bind(normalizeEmail(email)).run();
  }
}
