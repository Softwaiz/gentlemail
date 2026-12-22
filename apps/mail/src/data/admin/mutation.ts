import { closeUpdateNews, setUpdateCheck } from "@/lib/updates";

/*
 * What only admins write to the database and no area owns: update checks, whose SQL is in lib/updates.ts and is called
 * from here. Reads are in query.ts.
 *
 * Called only from the server actions in app/actions/, which check that it's an admin (adminOnly), check what
 * was typed and choose the message shown. Nothing here does, so never add "use server" to this file: browsers
 * could then call these directly.
 */

export class AdminMutation {
  /* ---------- Updates ---------- */

  static async setUpdateCheck(on: boolean): Promise<void> {
    await setUpdateCheck(on);
  }

  /** Closes the notice for this version, for this person. */
  static async closeUpdateNews(userId: string, version: string): Promise<void> {
    await closeUpdateNews(userId, version);
  }
}
