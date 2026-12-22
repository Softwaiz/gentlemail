import { env } from "cloudflare:workers";
import type { Mailbox } from "@/lib/db";
import { exists, rows } from "../rows";

/*
 * The domains GentleMail receives and sends mail for. Writes are in mutation.ts. Whether a domain can send through
 * Amazon SES is about its senders (lib/senders.ts), not about this.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

export type Domain = { id: string; name: string; active: number; created_at: number };
export type DomainWithCount = Domain & { mailboxes: number };
type DomainName = Pick<Domain, "id" | "name">;

export class DomainQuery {
  /** Every domain, with how many mailboxes it has. */
  static async list(): Promise<DomainWithCount[]> {
    return rows<DomainWithCount>(
      env.DB.prepare(
        `SELECT d.*, (SELECT COUNT(*) FROM mailboxes m WHERE m.address LIKE '%@' || d.name) AS mailboxes
         FROM domains d ORDER BY d.name`,
      ),
    );
  }

  /** Every domain's id and name: what a key or an assistant can be given. */
  static async names(): Promise<DomainName[]> {
    return rows<DomainName>(env.DB.prepare("SELECT id, name FROM domains ORDER BY name"));
  }

  /** The names of these domains, and of no other. */
  static async namesOf(ids: string[]): Promise<DomainName[]> {
    return rows<DomainName>(env.DB.prepare("SELECT id, name FROM domains WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)));
  }

  static async exists(id: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM domains WHERE id = ?").bind(id));
  }

  static async get(id: string): Promise<Domain | null> {
    return env.DB.prepare("SELECT * FROM domains WHERE id = ?").bind(id).first<Domain>();
  }

  static async byName(name: string): Promise<Domain | null> {
    return env.DB.prepare("SELECT * FROM domains WHERE name = ?").bind(name).first<Domain>();
  }

  /** Whether this domain is in the app and turned on: mail can be sent from it, and mailboxes made on it. */
  static async isActive(name: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM domains WHERE name = ? AND active = 1").bind(name));
  }

  static async mailboxes(name: string): Promise<Mailbox[]> {
    return rows<Mailbox>(env.DB.prepare("SELECT * FROM mailboxes WHERE address LIKE ? ORDER BY address").bind(`%@${name}`));
  }

  static async hasMailboxes(name: string): Promise<boolean> {
    return exists(env.DB.prepare("SELECT 1 FROM mailboxes WHERE address LIKE ? LIMIT 1").bind(`%@${name}`));
  }
}
