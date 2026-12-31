import { and, eq, inArray, lt, type SQL, sql } from "drizzle-orm";
import { FIELDS_MAX_BYTES, type ListField, type MemberSource, type MemberStatus, fieldsBytes } from "@/lib/lists";
import { chunks, newId, now } from "@/lib/util";
import { batch, db } from "../db";
import { apiKeyListGrants, erasedSubscribers, listFields, listMembers, lists, subscribeRequests, subscribers, webhookDeliveries } from "../schema";
import type { SubscribeRequest } from "./query";

/*
 * Changes to lists, their fields and who is on them. Reads are in query.ts. Whether a change may be made (someone
 * who left is never put back by the operator, someone erased is never written) is decided in lib/lists/, before
 * calling; the statements here hold the same rules again, so a change made meanwhile can't get around them.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file: browsers could then
 * call these directly.
 *
 * The writes that hold those rules (insert only if, upserts that merge JSON, several people in one statement) are SQL
 * through sql``: the query builder would hide them.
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
    await db.insert(lists).values({ id, name, description, confirm: confirm ? 1 : 0, created_at: t, updated_at: t });
    return id;
  }

  /** `senderId`: null for no sender; undefined keeps the one it has. */
  static async save(id: string, { name, description, confirm, senderId }: Settings & { senderId?: string | null }): Promise<void> {
    await db
      .update(lists)
      .set({ name, description, confirm: confirm ? 1 : 0, ...(senderId !== undefined && { sender_id: senderId }), updated_at: now() })
      .where(eq(lists.id, id));
  }

  /** Deletes a list with its members. People left on no list at all are removed too: nothing is kept about them for nothing. */
  static async remove(id: string): Promise<void> {
    await db.batch([
      db.delete(lists).where(eq(lists.id, id)),
      db.delete(apiKeyListGrants).where(eq(apiKeyListGrants.list_id, id)),
      db.delete(subscribers).where(sql`NOT EXISTS (SELECT 1 FROM list_members lm WHERE lm.subscriber_id = ${subscribers.id})`),
    ]);
  }

  /**
   * Adds a field at the end. "taken": the list already has one with this key. "kind": another list has this key as
   * a Data field and this one isn't, or the other way round (a value is the person's, on every list: a variable is
   * Data everywhere or nowhere, so a Data value never shows as text, nor text overwrites it).
   */
  static async addField(listId: string, { key, label, type }: Omit<ListField, "position">): Promise<"added" | "taken" | "kind"> {
    const otherKind = sql`EXISTS (SELECT 1 FROM list_fields WHERE key = ${key} AND (type = 'data') != (${type} = 'data'))`;
    // After the last one, even when an earlier field was removed (a count could repeat a position still in use).
    const [r, clash] = await batch([
      sql`INSERT OR IGNORE INTO list_fields (list_id, key, label, type, position)
          SELECT ${listId}, ${key}, ${label}, ${type}, next FROM (SELECT COALESCE(MAX(position), -1) + 1 AS next FROM list_fields WHERE list_id = ${listId})
          WHERE NOT ${otherKind}`,
      sql`SELECT ${otherKind} AS clash`,
    ]);
    if (r.meta.changes > 0) return "added";
    return (clash.results[0] as { clash: number }).clash ? "kind" : "taken";
  }

  /** The values people already have stay on them, in case the field comes back. */
  static async removeField(listId: string, key: string): Promise<void> {
    await db.delete(listFields).where(and(eq(listFields.list_id, listId), eq(listFields.key, key)));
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
    const statements: SQL[] = [];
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
      for (const part of byBytes(people, 11)) {
        const rows = part.map(
          ([email, g]) =>
            sql`(${newId()}, ${email}, ${g.first_name ?? ""}, ${g.last_name ?? ""}, ${g.language ?? null}, ${JSON.stringify(g.fields)}, ${t}, ${t}, ${hashOf.get(email)})`,
        );
        statements.push(
          sql`INSERT INTO subscribers (id, email, first_name, last_name, language, fields, created_at, updated_at)
              SELECT column1, column2, column3, column4, column5, column6, column7, column8
              FROM (VALUES ${sql.join(rows, sql`, `)})
              WHERE column9 NOT IN (SELECT email_hash FROM erased_subscribers)
              ON CONFLICT (email) DO UPDATE SET ${sql.raw(set.join(", "))}`,
        );
      }
    }
    const joined: number[] = []; // statements whose rows are people who just joined
    const finals: number[] = []; // statements reading each person's id and status after the write
    for (const part of chunks([...given.keys()])) {
      const ids = sql`(SELECT id FROM subscribers WHERE email IN ${part})`;
      // The patch went in as it was given: a new person keeps no "removed" (null) values.
      statements.push(sql`UPDATE subscribers SET fields = json_patch('{}', fields) WHERE email IN ${part} AND fields LIKE '%null%'`);
      // Someone already on the list was touched now, whatever their status (it doesn't change).
      statements.push(sql`UPDATE list_members SET updated_at = ${t} WHERE list_id = ${listId} AND subscriber_id IN ${ids}`);
      joined.push(statements.length);
      statements.push(
        sql`INSERT INTO list_members (list_id, subscriber_id, status, source, joined_at, created_at, updated_at)
            SELECT ${listId}, id, 'subscribed', ${source}, ${t}, ${t}, ${t} FROM subscribers WHERE email IN ${part}
            ON CONFLICT (list_id, subscriber_id) DO NOTHING RETURNING subscriber_id`,
      );
      // A pending member the operator vouches for is subscribed. Anyone who left stays as they are.
      joined.push(statements.length);
      statements.push(
        sql`UPDATE list_members SET status = 'subscribed', joined_at = ${t}, updated_at = ${t}
            WHERE list_id = ${listId} AND status = 'pending' AND subscriber_id IN ${ids} RETURNING subscriber_id`,
      );
      finals.push(statements.length);
      statements.push(sql`SELECT s.id, s.email, lm.status FROM subscribers s JOIN list_members lm ON lm.subscriber_id = s.id AND lm.list_id = ${listId} WHERE s.email IN ${part}`);
    }
    const results = statements.length ? await batch(statements) : [];
    const justJoined = new Set(joined.flatMap((i) => (results[i].results as { subscriber_id: string }[]).map((r) => r.subscriber_id)));
    const after = new Map(finals.flatMap((i) => (results[i].results as { id: string; email: string; status: MemberStatus }[]).map((r) => [r.email, r] as const)));
    return { justJoined, after };
  }

  /**
   * Replaces a subscriber's details, unless the address was erased meanwhile (`erasedHash`: the new address's).
   * False when nothing was written. Throws on a UNIQUE error if someone else was given the address meanwhile.
   */
  static async updateSubscriber(id: string, d: Details & { email: string; fields: string }, erasedHash: string): Promise<boolean> {
    const r = await db
      .update(subscribers)
      .set({ email: d.email, first_name: d.first_name, last_name: d.last_name, language: d.language, fields: d.fields, updated_at: now() })
      .where(and(eq(subscribers.id, id), sql`NOT EXISTS (SELECT 1 FROM erased_subscribers WHERE email_hash = ${erasedHash})`));
    return r.meta.changes > 0;
  }

  /**
   * Takes someone off a list: marked unsubscribed, kept so they're never added back by mistake. A confirmation link
   * still waiting stops working, so an old email can't put them back. False if they weren't on it (or had left).
   */
  static async unsubscribe(listId: string, subscriberId: string, via: "link" | "header" | "api" | "manual"): Promise<boolean> {
    const t = now();
    const [r] = await db.batch([
      db
        .update(listMembers)
        .set({ status: "unsubscribed", left_at: t, left_via: via, updated_at: t })
        .where(and(eq(listMembers.list_id, listId), eq(listMembers.subscriber_id, subscriberId), inArray(listMembers.status, ["pending", "subscribed"]))),
      db
        .delete(subscribeRequests)
        .where(and(eq(subscribeRequests.list_id, listId), sql`${subscribeRequests.email} = (SELECT email FROM subscribers WHERE id = ${subscriberId})`)),
    ]);
    return r.meta.changes > 0;
  }

  /**
   * Erases a person at their request: from every list, with their details and the webhook deliveries about them,
   * sent or not. Only the hash of their address is kept (`erasedHash`), so they're never added back by the operator.
   */
  static async eraseSubscriber(id: string, email: string, erasedHash: string): Promise<void> {
    await db.batch([
      db.delete(webhookDeliveries).where(sql`${webhookDeliveries.event} LIKE 'subscriber.%' AND json_extract(${webhookDeliveries.payload}, '$.data.id') = ${id}`),
      db.insert(erasedSubscribers).values({ email_hash: erasedHash, erased_at: now() }).onConflictDoNothing(),
      // A confirmation link waiting for them stops working too.
      db.delete(subscribeRequests).where(eq(subscribeRequests.email, email)),
      db.delete(subscribers).where(eq(subscribers.id, id)),
    ]);
  }

  /** The language their emails come in, chosen on the unsubscribe page. */
  static async setLanguage(subscriberId: string, language: string | null): Promise<void> {
    await db.update(subscribers).set({ language, updated_at: now() }).where(eq(subscribers.id, subscriberId));
  }

  /* ---------- The public pages ---------- */

  /** The subscriber with this address, created with these details if there's none (two at once land on one row). */
  static async ensureSubscriber(email: string, d: Details, t: number): Promise<string> {
    const [row] = await db
      .insert(subscribers)
      .values({ id: newId(), email, first_name: d.first_name, last_name: d.last_name, language: d.language, created_at: t, updated_at: t })
      .onConflictDoUpdate({ target: subscribers.email, set: { updated_at: sql`${subscribers.updated_at}` } })
      .returning({ id: subscribers.id });
    return row!.id;
  }

  /**
   * Someone subscribing on the page of a list without confirmation. Their details only fill what's empty: a stranger
   * typing an address mustn't rewrite what's known about its owner. Only someone new or waiting becomes subscribed.
   */
  static async joinFromPage(listId: string, subscriberId: string, d: Details, t: number): Promise<void> {
    await db.batch([
      db
        .update(subscribers)
        .set({
          first_name: sql`CASE WHEN ${subscribers.first_name} = '' THEN ${d.first_name} ELSE ${subscribers.first_name} END`,
          last_name: sql`CASE WHEN ${subscribers.last_name} = '' THEN ${d.last_name} ELSE ${subscribers.last_name} END`,
          language: sql`COALESCE(${subscribers.language}, ${d.language})`,
          updated_at: t,
        })
        .where(eq(subscribers.id, subscriberId)),
      db
        .insert(listMembers)
        .values({ list_id: listId, subscriber_id: subscriberId, status: "subscribed", source: "page", joined_at: t, created_at: t, updated_at: t })
        .onConflictDoUpdate({
          target: [listMembers.list_id, listMembers.subscriber_id],
          set: { status: "subscribed", joined_at: sql`excluded.joined_at`, updated_at: sql`excluded.updated_at` },
          setWhere: eq(listMembers.status, "pending"),
        }),
    ]);
  }

  /** Saves a request to confirm by email, once the email went out. The same address again renews it, keeping its id. */
  static async saveRequest(id: string, listId: string, email: string, d: Details, t: number): Promise<void> {
    await db
      .insert(subscribeRequests)
      .values({ id, list_id: listId, email, first_name: d.first_name, last_name: d.last_name, language: d.language, created_at: t })
      .onConflictDoUpdate({
        target: [subscribeRequests.list_id, subscribeRequests.email],
        set: {
          first_name: sql`excluded.first_name`,
          last_name: sql`excluded.last_name`,
          language: sql`excluded.language`,
          created_at: sql`excluded.created_at`,
          confirmed_at: null,
        },
      });
  }

  /**
   * Someone confirmed by email: subscribed to the list, back if they had left, with the details they typed. They
   * proved the address is theirs and asked to come back, so an erasure they asked for before (`erasedHash`) no longer holds.
   */
  static async confirm(listId: string, subscriberId: string, request: SubscribeRequest, erasedHash: string, t: number): Promise<void> {
    await db.batch([
      db
        .update(subscribers)
        .set({
          first_name: sql`CASE WHEN ${request.first_name} != '' THEN ${request.first_name} ELSE ${subscribers.first_name} END`,
          last_name: sql`CASE WHEN ${request.last_name} != '' THEN ${request.last_name} ELSE ${subscribers.last_name} END`,
          language: sql`COALESCE(${request.language}, ${subscribers.language})`,
          updated_at: t,
        })
        .where(eq(subscribers.id, subscriberId)),
      db
        .insert(listMembers)
        .values({ list_id: listId, subscriber_id: subscriberId, status: "subscribed", source: "page", joined_at: t, created_at: t, updated_at: t })
        .onConflictDoUpdate({
          target: [listMembers.list_id, listMembers.subscriber_id],
          set: { status: "subscribed", joined_at: sql`excluded.joined_at`, left_at: null, left_via: null, updated_at: sql`excluded.updated_at` },
        }),
      db.delete(erasedSubscribers).where(eq(erasedSubscribers.email_hash, erasedHash)),
      db.update(subscribeRequests).set({ confirmed_at: t }).where(eq(subscribeRequests.id, request.id)),
    ]);
  }

  /** Confirmation requests made before this time (nobody clicked within the week). */
  static async purgeRequests(before: number): Promise<void> {
    await db.delete(subscribeRequests).where(lt(subscribeRequests.created_at, before));
  }
}
