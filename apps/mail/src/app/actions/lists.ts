"use server";

import { env, waitUntil } from "cloudflare:workers";
import { requestInfo, serverAction } from "rwsdk/worker";
import { type ActionResult, campaignsOnly, fail, ok, text } from "@/app/actions/guards";
import {
  FIELD_TYPES,
  type FieldType,
  cleanName,
  deleteList,
  emitMemberEvents,
  eraseSubscriber,
  fieldKeyProblem,
  fieldsOf,
  getList,
  keyFromLabel,
  parseFields,
  readFieldValues,
  saveSubscriber,
  unsubscribe,
  updateSubscriber,
} from "@/lib/lists";
import { newId, now } from "@/lib/util";
import { t } from "@lingui/core/macro";

/*
 * Lists and their subscribers. Every function checks the caller may manage lists (campaignsOnly), whatever page it's
 * posted from, and that the list it names exists.
 */

const listGone = () => fail(t({ id: "lists.list_gone", message: "This list no longer exists." }));

/**
 * The person in an Add or Edit form. `keepBlank` (Add): what's left empty keeps what's known, since the person may
 * already be on other lists with their name, language and fields. Edit shows the current values, so empty clears.
 */
async function readSubscriber(listId: string, form: FormData, keepBlank = false, current: Record<string, unknown> = {}) {
  const fields = await fieldsOf(listId);
  const input: Record<string, unknown> = {};
  for (const f of fields) {
    const v = form.get(`field_${f.key}`);
    if (v === null || (keepBlank && !String(v).trim())) continue;
    // Left as it was: not rewritten, so a value of another type (another list's field with the same variable) stays.
    if (Object.hasOwn(current, f.key) && String(current[f.key]) === String(v).trim()) continue;
    input[f.key] = v;
  }
  const { values, invalid } = readFieldValues(fields, input);
  const given = (name: string) => {
    const v = text(form, name);
    return keepBlank && !v ? undefined : v;
  };
  const language = text(form, "language");
  return {
    invalid,
    subscriber: {
      email: text(form, "email"),
      firstName: given("first_name"),
      lastName: given("last_name"),
      language: language && language !== "none" ? language : keepBlank ? undefined : null,
      fields: values,
    },
  };
}

const fieldInvalid = (label: string) => fail(t({ id: "lists.field_invalid", message: `${label} isn't valid: a number, or a date such as 2026-12-31.` }));

/* ---------- Lists ---------- */

export const createListAction = serverAction([
  campaignsOnly,
  async (form: FormData): Promise<ActionResult> => {
    const name = cleanName(text(form, "name"));
    if (!name) return fail(t({ id: "lists.enter_name", message: "Give the list a name, such as Product updates." }));
    const id = newId();
    const at = now();
    const first = !(await env.DB.prepare("SELECT 1 FROM lists LIMIT 1").first());
    await env.DB.prepare("INSERT INTO lists (id, name, description, confirm, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, name, text(form, "description").slice(0, 1000), form.get("confirm") ? 1 : 0, at, at)
      .run();
    // The instance's first list: its page congratulates instead of the notice.
    if (first) return ok(undefined, { redirect: `/lists/${id}?first=1` });
    return ok(t({ id: "lists.created", message: "List created." }), { redirect: `/lists/${id}` });
  },
]);

export const updateListAction = serverAction([
  campaignsOnly,
  async (form: FormData): Promise<ActionResult> => {
    const id = text(form, "id");
    const list = await getList(id);
    if (!list) return listGone();
    const name = cleanName(text(form, "name"));
    if (!name) return fail(t({ id: "lists.enter_name", message: "Give the list a name, such as Product updates." }));
    // The sender is chosen by admins only (senders are theirs); the field is only in an admin's form.
    let senderId: string | null | undefined;
    if (form.has("sender_id")) {
      if (requestInfo.ctx.user?.role !== "admin") return fail(t({ id: "lists.sender_admins", message: "Only admins choose a list's sender." }));
      const chosen = text(form, "sender_id");
      senderId = chosen && chosen !== "none" ? chosen : null;
      if (senderId && senderId !== list.sender_id && !(await env.DB.prepare("SELECT 1 FROM senders WHERE id = ? AND status = 'verified'").bind(senderId).first()))
        return fail(t({ id: "lists.sender_unverified", message: "Choose a verified sender." }));
    }
    await env.DB.prepare("UPDATE lists SET name = ?, description = ?, confirm = ?, sender_id = CASE WHEN ? THEN ? ELSE sender_id END, updated_at = ? WHERE id = ?")
      .bind(name, text(form, "description").slice(0, 1000), form.get("confirm") ? 1 : 0, senderId === undefined ? 0 : 1, senderId ?? null, now(), id)
      .run();
    return ok(t({ id: "lists.saved", message: "List saved." }));
  },
]);

export const deleteListAction = serverAction([
  campaignsOnly,
  async (id: string, typed: string): Promise<ActionResult> => {
    const list = await getList(id);
    if (!list) return listGone();
    if (typed.trim().toLowerCase() !== list.name.toLowerCase()) return fail(t({ id: "lists.type_name", message: "Type the list's name to delete it." }));
    await deleteList(id);
    return ok(t({ id: "lists.deleted", message: `${list.name} deleted.` }), { redirect: "/lists" });
  },
]);

/* ---------- Fields ---------- */

export const addFieldAction = serverAction([
  campaignsOnly,
  async (form: FormData): Promise<ActionResult> => {
    const listId = text(form, "list_id");
    if (!(await getList(listId))) return listGone();
    const label = cleanName(text(form, "label")).slice(0, 60);
    if (!label) return fail(t({ id: "lists.field_label", message: "Name the field, such as Company." }));
    const key = text(form, "key") || keyFromLabel(label);
    // A name with no Latin letters ("Компания") makes no variable by itself.
    if (!key) return fail(t({ id: "lists.field_key_needed", message: "Type a variable for this field, such as company: its name has no letters a variable can use." }));
    const problem = fieldKeyProblem(key);
    if (problem === "reserved") return fail(t({ id: "lists.field_reserved", message: `${key} is already a variable every subscriber has. Choose another name.` }));
    if (problem) return fail(t({ id: "lists.field_key_format", message: "The variable name uses lowercase letters, digits and _, and starts with a letter." }));
    const type = (FIELD_TYPES as string[]).includes(text(form, "type")) ? (text(form, "type") as FieldType) : "text";
    // After the last one, even when an earlier field was removed (a count could repeat a position still in use).
    const r = await env.DB.prepare(
      "INSERT OR IGNORE INTO list_fields (list_id, key, label, type, position) SELECT ?, ?, ?, ?, COALESCE(MAX(position), -1) + 1 FROM list_fields WHERE list_id = ?",
    )
      .bind(listId, key, label, type, listId)
      .run();
    if (!r.meta.changes) return fail(t({ id: "lists.field_exists", message: `This list already has a field called ${key}.` }));
    return ok(t({ id: "lists.field_added", message: "Field added." }));
  },
]);

/** Removes a field from the list. The values people already have stay on them, in case it comes back. */
export const removeFieldAction = serverAction([
  campaignsOnly,
  async (listId: string, key: string): Promise<ActionResult> => {
    await env.DB.prepare("DELETE FROM list_fields WHERE list_id = ? AND key = ?").bind(listId, key).run();
    return ok(t({ id: "lists.field_removed", message: "Field removed." }));
  },
]);

/* ---------- Subscribers ---------- */

/** Adds someone by hand. The person adding them says they agreed to receive this list. */
export const addSubscriberAction = serverAction([
  campaignsOnly,
  async (form: FormData): Promise<ActionResult> => {
    const listId = text(form, "list_id");
    if (!(await getList(listId))) return listGone();
    if (!form.get("consent")) return fail(t({ id: "lists.consent_needed", message: "Only add people who agreed to receive this list. Tick the box to confirm they did." }));
    const { subscriber, invalid } = await readSubscriber(listId, form, true);
    if (invalid) return fieldInvalid(invalid.label);
    const { outcome, id } = await saveSubscriber(listId, subscriber, "manual");
    if (outcome === "added" && id) waitUntil(emitMemberEvents("subscriber.subscribed", listId, [id]).catch((e) => console.error("list webhook failed", e)));
    switch (outcome) {
      case "invalid_email":
        return fail(t({ id: "lists.enter_email", message: "Enter a valid email address." }));
      case "erased":
        return fail(t({ id: "lists.erased", message: "This person asked to be erased. They can only come back by subscribing again themselves." }));
      case "left":
        return ok(t({ id: "lists.left_kept", message: "This person unsubscribed from this list, so they stay off it. Their details were updated." }));
      case "updated":
        return ok(t({ id: "lists.already_there", message: "Already on the list. Their details were updated." }));
      default:
        return ok(t({ id: "lists.subscriber_added", message: "Subscriber added." }));
    }
  },
]);

export const updateSubscriberAction = serverAction([
  campaignsOnly,
  async (form: FormData): Promise<ActionResult> => {
    const listId = text(form, "list_id");
    const subscriberId = text(form, "subscriber_id");
    const row = await env.DB.prepare("SELECT fields FROM subscribers WHERE id = ?").bind(subscriberId).first<{ fields: string }>();
    const { subscriber, invalid } = await readSubscriber(listId, form, false, parseFields(row?.fields ?? "{}"));
    if (invalid) return fieldInvalid(invalid.label);
    switch (await updateSubscriber(listId, subscriberId, subscriber)) {
      case "missing":
        return fail(t({ id: "lists.subscriber_gone", message: "This person is no longer on the list." }));
      case "invalid_email":
        return fail(t({ id: "lists.enter_email", message: "Enter a valid email address." }));
      case "taken":
        return fail(t({ id: "lists.email_taken", message: "Another subscriber already has this address." }));
      case "erased":
        return fail(t({ id: "lists.erased", message: "This person asked to be erased. They can only come back by subscribing again themselves." }));
      default:
        return ok(t({ id: "lists.subscriber_saved", message: "Subscriber saved." }));
    }
  },
]);

/** Takes someone off the list. It can't be undone from here: only they can subscribe again. */
export const unsubscribeAction = serverAction([
  campaignsOnly,
  async (listId: string, subscriberId: string): Promise<ActionResult> => {
    if (!(await unsubscribe(listId, subscriberId, "manual"))) return fail(t({ id: "lists.not_subscribed", message: "This person isn't subscribed to this list." }));
    waitUntil(emitMemberEvents("subscriber.unsubscribed", listId, [subscriberId]).catch((e) => console.error("list webhook failed", e)));
    return ok(t({ id: "lists.unsubscribed", message: "Unsubscribed. They won't get this list's campaigns any more." }));
  },
]);

/** Erases a person at their request, from every list. The typed address confirms it. */
export const eraseSubscriberAction = serverAction([
  campaignsOnly,
  async (listId: string, subscriberId: string, typed: string): Promise<ActionResult> => {
    const row = await env.DB.prepare(
      "SELECT s.email FROM subscribers s JOIN list_members lm ON lm.subscriber_id = s.id WHERE s.id = ? AND lm.list_id = ?",
    )
      .bind(subscriberId, listId)
      .first<{ email: string }>();
    if (!row) return fail(t({ id: "lists.subscriber_gone", message: "This person is no longer on the list." }));
    if (typed.trim().toLowerCase() !== row.email.toLowerCase()) return fail(t({ id: "lists.type_email", message: "Type their address to erase them." }));
    await eraseSubscriber(subscriberId);
    return ok(t({ id: "lists.subscriber_erased", message: "Erased from every list. Only a fingerprint of the address is kept, so they aren't added again." }));
  },
]);
