import { env } from "cloudflare:workers";
import type { ListField } from "@/lib/lists";
import { newId, now } from "@/lib/util";

/*
 * Changes to lists and their fields. Reads are in query.ts. Who is on a list changes in lib/lists/ only, where the
 * rules about consent are.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

type Settings = { name: string; description: string; confirm: boolean };

export class ListMutation {
  /** Returns the new list's id. */
  static async add({ name, description, confirm }: Settings): Promise<string> {
    const id = newId();
    const t = now();
    await env.DB.prepare("INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, name, description, confirm ? 1 : 0, t, t)
      .run();
    return id;
  }

  /** `senderId`: null for no sender; undefined keeps the one it has. */
  static async save(id: string, { name, description, confirm, senderId }: Settings & { senderId?: string | null }): Promise<void> {
    await env.DB.prepare("UPDATE lists SET name = ?, description = ?, confirm = ?, sender_id = CASE WHEN ? THEN ? ELSE sender_id END, updated_at = ? WHERE id = ?")
      .bind(name, description, confirm ? 1 : 0, senderId === undefined ? 0 : 1, senderId ?? null, now(), id)
      .run();
  }

  /** Deletes a list with its members. People left on no list at all are removed too: nothing is kept about them for nothing. */
  static async remove(id: string): Promise<void> {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM lists WHERE id = ?").bind(id),
      env.DB.prepare("DELETE FROM api_key_list_grants WHERE list_id = ?").bind(id),
      env.DB.prepare("DELETE FROM subscribers WHERE NOT EXISTS (SELECT 1 FROM list_members lm WHERE lm.subscriber_id = subscribers.id)"),
    ]);
  }

  /** Adds a field at the end; false if the list already has one with this key. */
  static async addField(listId: string, { key, label, type }: Omit<ListField, "position">): Promise<boolean> {
    // After the last one, even when an earlier field was removed (a count could repeat a position still in use).
    const r = await env.DB.prepare(
      "INSERT OR IGNORE INTO list_fields (list_id, key, label, type, position) SELECT ?, ?, ?, ?, COALESCE(MAX(position), -1) + 1 FROM list_fields WHERE list_id = ?",
    )
      .bind(listId, key, label, type, listId)
      .run();
    return r.meta.changes > 0;
  }

  /** The values people already have stay on them, in case the field comes back. */
  static async removeField(listId: string, key: string): Promise<void> {
    await env.DB.prepare("DELETE FROM list_fields WHERE list_id = ? AND key = ?").bind(listId, key).run();
  }
}
