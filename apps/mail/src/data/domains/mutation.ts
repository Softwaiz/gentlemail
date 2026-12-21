import { env } from "cloudflare:workers";
import { newId, now } from "@/lib/util";

/*
 * Everything written about the domains GentleMail receives and sends mail for. Reads are in query.ts.
 *
 * Nothing here checks access or what was typed: callers do, before calling. So never add "use server" to this file:
 * browsers could then call these directly.
 */

export class DomainMutation {
  /** Adds it turned on; returns its id. Throws (UNIQUE) if it's already there. */
  static async add(name: string): Promise<string> {
    const id = newId();
    await env.DB.prepare("INSERT INTO domains (id, name, active, created_at) VALUES (?, ?, 1, ?)").bind(id, name, now()).run();
    return id;
  }

  static async setActive(id: string, active: boolean): Promise<void> {
    await env.DB.prepare("UPDATE domains SET active = ? WHERE id = ?").bind(active ? 1 : 0, id).run();
  }

  /** With what API keys and assistants were given on it. Its mailboxes aren't touched: check there are none first. */
  static async remove(id: string): Promise<void> {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM domains WHERE id = ?").bind(id),
      env.DB.prepare("DELETE FROM api_key_grants WHERE target_type = 'domain' AND target_id = ?").bind(id),
    ]);
  }
}
