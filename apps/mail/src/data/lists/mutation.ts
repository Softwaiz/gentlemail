import { env } from "cloudflare:workers";
import { FIELDS_MAX_BYTES, type ListField, type MemberSource, type MemberStatus, fieldsBytes } from "@/lib/lists";
import type { SubscribeRequest } from "./query";
import { chunks, newId, now } from "@/lib/util";

/*
 * Changes to lists, their fields and who is on them. Reads are in query.ts. Whether a change may be made (someone
 * who left is never put back by the operator, someone erased is never written) is decided in lib/lists/, before
 * calling; the statements here hold the same rules again, so a change made meanwhile can't get around them.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 */

type Settings = { name: string; description: string; confirm: boolean };
type Details = { first_name: string; last_name: string; language: string | null };

/** What a call gave for one person: only these change. */
export type GivenDetails = { first_name?: string; last_name?: string; language?: string | null; fields: Record<string, unknown> };

/** A Data field's value is replaced whole, never merged into the one before: what keys it's given in an upsert. */
const replaced = (g: GivenDetails) =>
  Object.entries(g.fields)
    .filter(([, v]) => v !== null && typeof v === "object")
    .map(([k]) => k)
    .sort();


/**
 * People in groups of at most `n` whose given fields together stay under one row's worth, so a statement carrying
 * big Data fields stays within what D1 takes in one query. Someone bigger than that goes alone.
 */
function byBytes(people: [string, GivenDetails][], n: number): [string, GivenDetails][][] {
  const out: [string, GivenDetails][][] = [];
  let part: [string, GivenDetails][] = [];
  let bytes = 0;
  for (const p of people) {
    const size = fieldsBytes(p[1].fields);
    if (part.length && (part.length >= n || bytes + size > FIELDS_MAX_BYTES)) {
      out.push(part);
      part = [];
      bytes = 0;
    }
    part.push(p);
    bytes += size;
  }
  if (part.length) out.push(part);
  return out;
}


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

  /**
   * Adds a field at the end. "taken": the list already has one with this key. "kind": another list has this key as
   * a Data field and this one isn't, or the other way round (a value is the person's, on every list: a variable is
   * Data everywhere or nowhere, so a Data value never shows as text, nor text overwrites it).
   */
  static async addField(listId: string, { key, label, type }: Omit<ListField, "position">): Promise<"added" | "taken" | "kind"> {
    // After the last one, even when an earlier field was removed (a count could repeat a position still in use).
    const [r, clash] = await env.DB.batch([
      env.DB.prepare(
        `INSERT OR IGNORE INTO list_fields (list_id, key, label, type, position)
         SELECT ?, ?, ?, ?, next FROM (SELECT COALESCE(MAX(position), -1) + 1 AS next FROM list_fields WHERE list_id = ?)
         WHERE NOT EXISTS (SELECT 1 FROM list_fields WHERE key = ? AND (type = 'data') != (? = 'data'))`,
      ).bind(listId, key, label, type, listId, key, type),
      env.DB.prepare("SELECT 1 FROM list_fields WHERE key = ? AND (type = 'data') != (? = 'data') LIMIT 1").bind(key, type),
    ]);
    if (r.meta.changes > 0) return "added";
    return clash.results.length ? "kind" : "taken";
  }

  /** The values people already have stay on them, in case the field comes back. */
  static async removeField(listId: string, key: string): Promise<void> {
    await env.DB.prepare("DELETE FROM list_fields WHERE list_id = ? AND key = ?").bind(listId, key).run();
  }

  /* ---------- Who is on a list ---------- */

  /**
   * Adds people to a list as subscribed, or updates them (`given`: what was given for each address, decided and
   * checked by lib/lists/). Upserted on the address, so two calls adding the same new person land on one row; only
   * the details given change, fields merge (a Data field's value replaces the one before, null removes a value).
   * Someone who left stays off the list; someone erased (`hashOf`: each address's erasure hash) is never written.
   * `keepShared`: a name or language is only filled in where empty. In a handful of statements, whatever the count.
   * Returns who just joined, and each person's id and status afterwards (missing: erased).
   */
  static async saveMembers(
    listId: string,
    given: Map<string, GivenDetails>,
    hashOf: Map<string, string>,
    source: Exclude<MemberSource, "page">,
    keepShared: boolean,
  ): Promise<{ justJoined: Set<string>; after: Map<string, { id: string; email: string; status: MemberStatus }> }> {
    const t = now();
    const statements: D1PreparedStatement[] = [];
    // Upserts, grouped by which details were given (each group updates only those), 11 people a statement. A row
    // is skipped if the address was erased since the check above.
    const groups = new Map<string, [string, GivenDetails][]>();
    for (const entry of given) {
      const cols = (["first_name", "last_name", "language"] as const).filter((c) => c in entry[1]).join(",");
      const group = `${cols}|${replaced(entry[1]).join(",")}`;
      groups.set(group, [...(groups.get(group) ?? []), entry]);
    }
    for (const [group, people] of groups) {
      const [cols, objects] = group.split("|");
      const shared = (c: string) =>
        !keepShared ? `${c} = excluded.${c}`
        : c === "language" ? "language = COALESCE(subscribers.language, excluded.language)"
        : `${c} = CASE WHEN subscribers.${c} = '' THEN excluded.${c} ELSE subscribers.${c} END`;
      // json_patch merges an object into the one already there; a Data field's object or list is removed first, so
      // the new one replaces it. Keys are list field keys ([a-z][a-z0-9_]*, checked when the field was made).
      const clear = objects ? objects.split(",").filter((k) => /^[a-z][a-z0-9_]*$/.test(k)) : [];
      const before = clear.length ? `json_patch(fields, '${JSON.stringify(Object.fromEntries(clear.map((k) => [k, null])))}')` : "fields";
      const set = [...(cols ? cols.split(",") : []).map(shared), `fields = json_patch(${before}, excluded.fields)`, "updated_at = excluded.updated_at"];
      for (const part of byBytes(people, 11))
        statements.push(
          env.DB.prepare(
            `INSERT INTO subscribers (id, email, first_name, last_name, language, fields, created_at, updated_at)
             SELECT column1, column2, column3, column4, column5, column6, column7, column8
             FROM (VALUES ${part.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")})
             WHERE column9 NOT IN (SELECT email_hash FROM erased_subscribers)
             ON CONFLICT (email) DO UPDATE SET ${set.join(", ")}`,
          ).bind(
            ...part.flatMap(([email, g]) => [newId(), email, g.first_name ?? "", g.last_name ?? "", g.language ?? null, JSON.stringify(g.fields), t, t, hashOf.get(email)]),
          ),
        );
    }
    const joined: number[] = []; // statements whose rows are people who just joined
    const finals: number[] = []; // statements reading each person's id and status after the write
    for (const part of chunks([...given.keys()])) {
      const marks = part.map(() => "?").join(", ");
      statements.push(
        // The patch went in as it was given: a new person keeps no "removed" (null) values.
        env.DB.prepare(`UPDATE subscribers SET fields = json_patch('{}', fields) WHERE email IN (${marks}) AND fields LIKE '%null%'`).bind(...part),
      );
      // Someone already on the list was touched now, whatever their status (it doesn't change).
      statements.push(
        env.DB.prepare(`UPDATE list_members SET updated_at = ? WHERE list_id = ? AND subscriber_id IN (SELECT id FROM subscribers WHERE email IN (${marks}))`).bind(
          t,
          listId,
          ...part,
        ),
      );
      joined.push(statements.length);
      statements.push(
        env.DB.prepare(
          `INSERT INTO list_members (list_id, subscriber_id, status, source, joined_at, created_at, updated_at)
           SELECT ?, id, 'subscribed', ?, ?, ?, ? FROM subscribers WHERE email IN (${marks})
           ON CONFLICT (list_id, subscriber_id) DO NOTHING RETURNING subscriber_id`,
        ).bind(listId, source, t, t, t, ...part),
      );
      // A pending member the operator vouches for is subscribed. Anyone who left stays as they are.
      joined.push(statements.length);
      statements.push(
        env.DB.prepare(
          `UPDATE list_members SET status = 'subscribed', joined_at = ?, updated_at = ?
           WHERE list_id = ? AND status = 'pending' AND subscriber_id IN (SELECT id FROM subscribers WHERE email IN (${marks})) RETURNING subscriber_id`,
        ).bind(t, t, listId, ...part),
      );
      finals.push(statements.length);
      statements.push(
        env.DB.prepare(
          `SELECT s.id, s.email, lm.status FROM subscribers s JOIN list_members lm ON lm.subscriber_id = s.id AND lm.list_id = ? WHERE s.email IN (${marks})`,
        ).bind(listId, ...part),
      );
    }
    const results = statements.length ? await env.DB.batch<any>(statements) : [];
    const justJoined = new Set(joined.flatMap((i) => (results[i].results as { subscriber_id: string }[]).map((r) => r.subscriber_id)));
    const after = new Map(finals.flatMap((i) => (results[i].results as { id: string; email: string; status: MemberStatus }[]).map((r) => [r.email, r] as const)));
    return { justJoined, after };
  }

  /**
   * Replaces a subscriber's details, unless the address was erased meanwhile (`erasedHash`: the new address's).
   * False when nothing was written. Throws on a UNIQUE error if someone else was given the address meanwhile.
   */
  static async updateSubscriber(
    id: string,
    d: Details & { email: string; fields: string },
    erasedHash: string,
  ): Promise<boolean> {
    const r = await env.DB.prepare(
      "UPDATE subscribers SET email = ?, first_name = ?, last_name = ?, language = ?, fields = ?, updated_at = ? WHERE id = ? AND NOT EXISTS (SELECT 1 FROM erased_subscribers WHERE email_hash = ?)",
    )
      .bind(d.email, d.first_name, d.last_name, d.language, d.fields, now(), id, erasedHash)
      .run();
    return r.meta.changes > 0;
  }

  /**
   * Takes someone off a list: marked unsubscribed, kept so they're never added back by mistake. A confirmation link
   * still waiting stops working, so an old email can't put them back. False if they weren't on it (or had left).
   */
  static async unsubscribe(listId: string, subscriberId: string, via: "link" | "header" | "api" | "manual"): Promise<boolean> {
    const t = now();
    const [r] = await env.DB.batch([
      env.DB.prepare(
        "UPDATE list_members SET status = 'unsubscribed', left_at = ?, left_via = ?, updated_at = ? WHERE list_id = ? AND subscriber_id = ? AND status IN ('pending', 'subscribed')",
      ).bind(t, via, t, listId, subscriberId),
      env.DB.prepare("DELETE FROM subscribe_requests WHERE list_id = ? AND email = (SELECT email FROM subscribers WHERE id = ?)").bind(listId, subscriberId),
    ]);
    return r.meta.changes > 0;
  }

  /**
   * Erases a person at their request: from every list, with their details and the webhook deliveries about them,
   * sent or not. Only the hash of their address is kept (`erasedHash`), so they're never added back by the operator.
   */
  static async eraseSubscriber(id: string, email: string, erasedHash: string): Promise<void> {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM webhook_deliveries WHERE event LIKE 'subscriber.%' AND json_extract(payload, '$.data.id') = ?").bind(id),
      env.DB.prepare("INSERT OR IGNORE INTO erased_subscribers (email_hash, erased_at) VALUES (?, ?)").bind(erasedHash, now()),
      // A confirmation link waiting for them stops working too.
      env.DB.prepare("DELETE FROM subscribe_requests WHERE email = ?").bind(email),
      env.DB.prepare("DELETE FROM subscribers WHERE id = ?").bind(id),
    ]);
  }

  /** The language their emails come in, chosen on the unsubscribe page. */
  static async setLanguage(subscriberId: string, language: string | null): Promise<void> {
    await env.DB.prepare("UPDATE subscribers SET language = ?, updated_at = ? WHERE id = ?").bind(language, now(), subscriberId).run();
  }

  /* ---------- The public pages ---------- */

  /** The subscriber with this address, created with these details if there's none (two at once land on one row). */
  static async ensureSubscriber(email: string, d: Details, t: number): Promise<string> {
    const row = await env.DB.prepare(
      `INSERT INTO subscribers (id, email, first_name, last_name, language, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (email) DO UPDATE SET updated_at = updated_at RETURNING id`,
    )
      .bind(newId(), email, d.first_name, d.last_name, d.language, t, t)
      .first<{ id: string }>();
    return row!.id;
  }

  /**
   * Someone subscribing on the page of a list without confirmation. Their details only fill what's empty: a stranger
   * typing an address mustn't rewrite what's known about its owner. Only someone new or waiting becomes subscribed.
   */
  static async joinFromPage(listId: string, subscriberId: string, d: Details, t: number): Promise<void> {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE subscribers SET first_name = CASE WHEN first_name = '' THEN ? ELSE first_name END,
           last_name = CASE WHEN last_name = '' THEN ? ELSE last_name END, language = COALESCE(language, ?), updated_at = ? WHERE id = ?`,
      ).bind(d.first_name, d.last_name, d.language, t, subscriberId),
      env.DB.prepare(
        `INSERT INTO list_members (list_id, subscriber_id, status, source, joined_at, created_at, updated_at) VALUES (?, ?, 'subscribed', 'page', ?, ?, ?)
         ON CONFLICT (list_id, subscriber_id) DO UPDATE SET status = 'subscribed', joined_at = excluded.joined_at, updated_at = excluded.updated_at WHERE list_members.status = 'pending'`,
      ).bind(listId, subscriberId, t, t, t),
    ]);
  }

  /** Saves a request to confirm by email, once the email went out. The same address again renews it, keeping its id. */
  static async saveRequest(id: string, listId: string, email: string, d: Details, t: number): Promise<void> {
    await env.DB.prepare(
      `INSERT INTO subscribe_requests (id, list_id, email, first_name, last_name, language, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (list_id, email) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name, language = excluded.language,
         created_at = excluded.created_at, confirmed_at = NULL`,
    )
      .bind(id, listId, email, d.first_name, d.last_name, d.language, t)
      .run();
  }

  /**
   * Someone confirmed by email: subscribed to the list, back if they had left, with the details they typed. They
   * proved the address is theirs and asked to come back, so an erasure they asked for before (`erasedHash`) no longer holds.
   */
  static async confirm(listId: string, subscriberId: string, request: SubscribeRequest, erasedHash: string, t: number): Promise<void> {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE subscribers SET first_name = CASE WHEN ? != '' THEN ? ELSE first_name END, last_name = CASE WHEN ? != '' THEN ? ELSE last_name END,
           language = COALESCE(?, language), updated_at = ? WHERE id = ?`,
      ).bind(request.first_name, request.first_name, request.last_name, request.last_name, request.language, t, subscriberId),
      env.DB.prepare(
        `INSERT INTO list_members (list_id, subscriber_id, status, source, joined_at, created_at, updated_at) VALUES (?, ?, 'subscribed', 'page', ?, ?, ?)
         ON CONFLICT (list_id, subscriber_id) DO UPDATE SET status = 'subscribed', joined_at = excluded.joined_at, left_at = NULL, left_via = NULL, updated_at = excluded.updated_at`,
      ).bind(listId, subscriberId, t, t, t),
      env.DB.prepare("DELETE FROM erased_subscribers WHERE email_hash = ?").bind(erasedHash),
      env.DB.prepare("UPDATE subscribe_requests SET confirmed_at = ? WHERE id = ?").bind(t, request.id),
    ]);
  }

  /** Confirmation requests made before this time (nobody clicked within the week). */
  static async purgeRequests(before: number): Promise<void> {
    await env.DB.prepare("DELETE FROM subscribe_requests WHERE created_at < ?").bind(before).run();
  }
}
