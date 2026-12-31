import { eq } from "drizzle-orm";
import { normalizeEmail } from "@/lib/lists";
import { now } from "@/lib/util";
import { db } from "../db";
import { doNotSend } from "../schema";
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
    await db
      .insert(doNotSend)
      .values({ email: normalizeEmail(email), reason, detail: detail.slice(0, 500), created_at: now() })
      .onConflictDoNothing({ target: doNotSend.email });
  }

  static async remove(email: string): Promise<void> {
    await db.delete(doNotSend).where(eq(doNotSend.email, normalizeEmail(email)));
  }
}
