"use server";

import { AdminMutation } from "@/data/admin/mutation";
import { NotificationMutation } from "@/data/notifications/mutation";
import { AdminQuery } from "@/data/admin/query";
import { SenderMutation } from "@/data/senders/mutation";
import { SenderQuery } from "@/data/senders/query";
import { sesAccount, sesCredentials } from "@/lib/ses";
import { DomainMutation } from "@/data/domains/mutation";
import { DomainQuery } from "@/data/domains/query";
import { type WebhookFields, WebhookMutation } from "@/data/webhooks/mutation";
import { WebhookQuery } from "@/data/webhooks/query";
import { ApiKeyMutation } from "@/data/api-keys/mutation";
import { ApiKeyQuery } from "@/data/api-keys/query";
import { UserMutation } from "@/data/users/mutation";
import { UserQuery } from "@/data/users/query";
import { signatureProblemText } from "@/app/actions/signature-errors";
import { readSignature } from "@/lib/signature";
import { requestInfo, serverAction } from "rwsdk/worker";
import { type ActionResult, adminOnly, fail, ok, text } from "@/app/actions/guards";
import { grantsFromForm, listGrantsFromForm } from "@/lib/apikeys";
import { currentSessionId, hashPassword } from "@/lib/auth";
import { isContactsFor } from "@/lib/contacts";
import { domainOf } from "@/lib/db";
import { addSender, releaseSender } from "@/app/actions/add-sender";
import { sesMessage } from "@/app/actions/ses-errors";
import { normalizeEmail } from "@/lib/lists";
import type { MailboxSending } from "@/lib/route";
import { recheckDomain } from "@/lib/senders";
import { isEmail } from "@/lib/util";
import { EVENTS, attemptDelivery, sendTestEvent } from "@/lib/webhooks";
import { t } from "@lingui/core/macro";
import { MailboxQuery } from "@/data/mailboxes/query";
import { MailboxMutation } from "@/data/mailboxes/mutation";
import { ContactMutation } from "@/data/contacts/mutation";
import { isUniqueViolation } from "@/data/errors";

/*
 * Admin mutations. Each one checks the caller is an admin (adminOnly), then
 * returns an ActionResult; rwsdk re-renders the current page with fresh data.
 * The database calls themselves are in src/data/.
 */

const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const LOCAL_RE = /^[a-z0-9._+\-]+$/;

const me = () => requestInfo.ctx.user!;

/* ---------- Domains ---------- */

export const createDomain = serverAction([
  adminOnly,
  async (form: FormData): Promise<ActionResult> => {
    const name = text(form, "name").toLowerCase().replace(/^@/, "").replace(/\.$/, "");
    if (!DOMAIN_RE.test(name)) return fail(t({ id: "admin.doesnt_look_like_domain", message: "That doesn't look like a domain name, for example acme.com." }));
    if (await DomainQuery.byName(name)) return fail(t({ id: "admin.domain_exists", message: `${name} is already added.` }));
    const id = await DomainMutation.add(name);
    return ok(t({ id: "admin.domain_added", message: `${name} added. Finish connecting it below.` }), { redirect: `/admin/domains/${id}` });
  },
]);

export const setDomainActive = serverAction([
  adminOnly,
  async (id: string, active: boolean): Promise<ActionResult> => {
    await DomainMutation.setActive(id, active);
    return ok(active ? t({ id: "admin.domain_turned", message: "Domain turned on." }) : t({ id: "admin.domain_turned_off_mail", message: "Domain turned off. Its mail is now rejected." }));
  },
]);

export const deleteDomain = serverAction([
  adminOnly,
  async (id: string): Promise<ActionResult> => {
    const domain = await DomainQuery.get(id);
    if (!domain) return fail(t({ id: "admin.domain_no_longer_exists", message: "This domain no longer exists." }));
    const mailboxesFirst = () => fail(t({ id: "admin.delete_mailboxes_domain_first", message: "Delete the mailboxes on this domain first." }));
    if (await DomainQuery.hasMailboxes(domain.name)) return mailboxesFirst();
    // A mailbox created on it meanwhile keeps it.
    if (!(await DomainMutation.remove(id))) return mailboxesFirst();
    return ok(t({ id: "admin.domain_removed", message: `${domain.name} removed.` }), { redirect: "/admin/domains" });
  },
]);

/* ---------- Mailboxes ---------- */

/** Makes a mailbox's address a sender in Amazon SES, if it isn't one yet. */
async function senderFor(address: string, name: string): Promise<{ added: boolean; problem?: string | null } | { error: string }> {
  if (!(await sesAccount())) return { error: t({ id: "route.needs_ses", message: "To send through Amazon SES, connect your SES account first." }) };
  const email = normalizeEmail(address);
  if (await SenderQuery.byEmail(email)) return { added: false };
  const r = await addSender(email, name.slice(0, 100), true);
  // Added by someone else meanwhile: it's a sender, which is what's needed.
  if (!r.ok && !(await SenderQuery.byEmail(email))) return { error: r.error };
  return { added: r.ok, problem: r.ok ? r.problem : null };
}

/** The mailbox sends, but SES won't report bounces: said now, as when a sender is added by hand. */
const noEvents = (problem: string) => t({ id: "route.no_events", message: `Bounce reports aren't set up: ${problem}` });

/** Everything the New mailbox steps ask, at once: the mailbox, who can use it and how it sends. If any of it fails, none is kept. */
export const createMailbox = serverAction([
  adminOnly,
  async (form: FormData): Promise<ActionResult<MailboxSending>> => {
    const local = text(form, "local").toLowerCase();
    const domain = text(form, "domain").toLowerCase();
    if (!domain) return fail(t({ id: "admin.pick_domain", message: "Pick a domain." }));
    if (!(await DomainQuery.isActive(domain))) return fail(t({ id: "admin.domain_unknown_turned_off", message: "That domain is unknown or turned off." }));
    const address = `${local}@${domain}`;
    if (!LOCAL_RE.test(local) || !isEmail(address)) return fail(t({ id: "admin.use_letters_numbers_dots", message: "Use letters, numbers, dots, dashes or + before the @." }));
    if (await MailboxQuery.addressTaken(address)) return fail(t({ id: "admin.mailbox_exists", message: `${address} already exists.` }));
    const via = text(form, "send_via") || "cloudflare";
    if (via !== "cloudflare" && via !== "ses") return fail(t({ id: "route.pick", message: "Choose Cloudflare or Amazon SES." }));
    const name = text(form, "display_name") || local;
    // SES first: if it refuses, there's no mailbox yet, and the steps are still open to try again.
    const sender: Awaited<ReturnType<typeof senderFor>> = via === "ses" ? await senderFor(address, name) : { added: false };
    if ("error" in sender) return fail(sender.error);
    // The sender just added to SES goes again when nothing uses it: deleted in one statement, without asking SES, so a
    // mailbox made with it meanwhile (the same address tried again) or a list or campaign that chose it keeps it. The last
    // sender of a domain GentleMail added to SES stays, for an admin to remove: true when it did.
    const undoSender = async () => {
      const row = sender.added ? await SenderQuery.byEmail(address) : null;
      return !!row && !(await SenderMutation.removeUnused(row.id));
    };
    let id: string | null;
    try {
      id = await MailboxMutation.add({ address, domain, name, sendVia: via, memberIds: form.getAll("members").map(String) });
    } catch (e) {
      await undoSender();
      // The same address created twice at once.
      if (isUniqueViolation(e)) return fail(t({ id: "admin.mailbox_exists", message: `${address} already exists.` }));
      throw e;
    }
    // Its domain was deleted or turned off meanwhile, or the sender it found was being taken away.
    if (!id) {
      const kept = await undoSender();
      if (via === "ses" && (await DomainQuery.isActive(domain)) && !(await SenderQuery.byEmail(address)))
        return fail(t({ id: "admin.sender_removed_meanwhile", message: "Its sender was being removed at the same moment. Try again." }));
      if (kept)
        return fail(t({ id: "admin.domain_off_sender_kept", message: `That domain is unknown or turned off. Its sender, ${address}, stays in Campaigns → Settings → Senders: remove it there if you don't need it.` }));
      return fail(t({ id: "admin.domain_unknown_turned_off", message: "That domain is unknown or turned off." }));
    }
    // Otherwise no message: the page congratulates.
    return ok(sender.problem ? noEvents(sender.problem) : undefined, { data: await MailboxQuery.sending({ id, address, send_via: via }) });
  },
]);

export const updateMailbox = serverAction([
  adminOnly,
  async (form: FormData): Promise<ActionResult> => {
    const id = text(form, "id");
    const mailbox = await MailboxQuery.get(id);
    if (!mailbox) return fail(t({ id: "admin.mailbox_no_longer_exists", message: "This mailbox no longer exists." }));
    const signature = await readSignature(form, mailbox);
    if (signature.problem) return fail(signatureProblemText(signature.problem));
    const { statement, done } = await signature.save();
    await MailboxMutation.save(id, {
      name: text(form, "display_name") || mailbox.display_name,
      // The Signature tab doesn't show the switch; without this, saving it would turn the mailbox off.
      active: form.get("part") === "signature" ? !!mailbox.active : form.get("active") === "on" || form.get("active") === "1",
      signature: statement,
    });
    await done();
    return ok(t({ id: "admin.mailbox_saved", message: "Mailbox saved." }));
  },
]);

/**
 * Whether a mailbox's mail goes out through Cloudflare or Amazon SES. Choosing SES also makes its address a sender there,
 * if it isn't one yet. Until SES has found the domain's DNS records, Cloudflare sends; then SES takes over by itself.
 */
export const setMailboxRoute = serverAction([
  adminOnly,
  async (form: FormData): Promise<ActionResult<MailboxSending>> => {
    const via = text(form, "send_via");
    if (via !== "cloudflare" && via !== "ses") return fail(t({ id: "route.pick", message: "Choose Cloudflare or Amazon SES." }));
    const mailbox = await MailboxQuery.get(text(form, "id"));
    if (!mailbox) return fail(t({ id: "admin.mailbox_no_longer_exists", message: "This mailbox no longer exists." }));
    let problem: string | null | undefined;
    if (via === "ses") {
      const sender = await senderFor(mailbox.address, mailbox.display_name);
      if ("error" in sender) return fail(sender.error);
      problem = sender.problem;
    }
    await MailboxMutation.setRoute(mailbox.id, via);
    const data = await MailboxQuery.sending({ ...mailbox, send_via: via });
    if (problem) return ok(noEvents(problem), { data });
    return ok(
      via === "cloudflare"
        ? t({ id: "route.saved_cloudflare", message: `${mailbox.address} now sends through Cloudflare.` })
        : data.status === "verified"
          ? t({ id: "route.saved_ses", message: `${mailbox.address} now sends through Amazon SES.` })
          : t({ id: "route.saved_pending", message: "Sender added. Now add its DNS records." }),
      { data },
    );
  },
]);

/** Asks SES whether it has found the DNS records of a mailbox's domain. */
export const checkMailboxSending = serverAction([
  adminOnly,
  async (id: string): Promise<ActionResult<MailboxSending>> => {
    const mailbox = await MailboxQuery.get(String(id));
    if (!mailbox) return fail(t({ id: "admin.mailbox_no_longer_exists", message: "This mailbox no longer exists." }));
    try {
      const creds = await sesCredentials();
      if (!creds) return fail(t({ id: "route.needs_ses", message: "To send through Amazon SES, connect your SES account first." }));
      await recheckDomain(creds, domainOf(mailbox.address).toLowerCase());
    } catch (e) {
      return fail(sesMessage(e));
    }
    const data = await MailboxQuery.sending(mailbox);
    return ok(
      data.status === "verified"
        ? t({ id: "route.checked_verified", message: "Verified: Amazon SES can send for this domain." })
        : t({ id: "senders.checked_pending", message: "Not verified yet. DNS changes can take a while; check again later." }),
      { data },
    );
  },
]);

export const setMailboxMembers = serverAction([
  adminOnly,
  async (form: FormData): Promise<ActionResult> => {
    const id = text(form, "id");
    if (!(await MailboxQuery.exists(id))) return fail(t({ id: "admin.mailbox_no_longer_exists", message: "This mailbox no longer exists." }));
    await MailboxMutation.setMembers(id, form.getAll("members").map(String));
    return ok(t({ id: "admin.access_updated", message: "Access updated." }));
  },
]);

/** Who sees a mailbox's contacts, besides the people who can open it. */
export const setMailboxContacts = serverAction([
  adminOnly,
  async (form: FormData): Promise<ActionResult> => {
    const id = text(form, "id");
    const who = text(form, "contacts_for");
    if (!(await MailboxQuery.exists(id))) return fail(t({ id: "admin.mailbox_no_longer_exists", message: "This mailbox no longer exists." }));
    if (!isContactsFor(who)) return fail(t({ id: "admin.contacts_choose", message: "Choose who sees this mailbox's contacts." }));
    await ContactMutation.setViewers(id, who, form.getAll("viewers").map(String));
    return ok(t({ id: "admin.contacts_saved", message: "Saved. It applies right away." }));
  },
]);

export const deleteMailbox = serverAction([
  adminOnly,
  async (id: string, confirm: string, withSender = false): Promise<ActionResult> => {
    const mailbox = await MailboxQuery.get(id);
    if (!mailbox) return fail(t({ id: "admin.mailbox_no_longer_exists", message: "This mailbox no longer exists." }));
    if (confirm.trim().toLowerCase() !== mailbox.address.toLowerCase()) return fail(t({ id: "admin.type_exact_address_confirm", message: "Type the exact address to confirm." }));
    // SES first: if it refuses, nothing is deleted, and it can be tried again (or without the sender).
    const sender = withSender === true ? await SenderQuery.byEmail(mailbox.address) : null;
    const problem = sender && (await releaseSender(sender, mailbox.id));
    if (problem) return fail(problem);
    await MailboxMutation.remove(id, sender?.id);
    const done = sender
      ? t({ id: "admin.mailbox_sender_deleted", message: `${mailbox.address} and its sender deleted.` })
      : t({ id: "admin.mailbox_deleted", message: `${mailbox.address} deleted.` });
    return ok(done, { redirect: "/admin/mailboxes" });
  },
]);

/* ---------- Users ---------- */

export const createUserAction = serverAction([
  adminOnly,
  async (form: FormData): Promise<ActionResult> => {
    const email = text(form, "email").toLowerCase();
    const password = String(form.get("password") ?? "");
    const role = text(form, "role") === "admin" ? "admin" : "member";
    if (!text(form, "name")) return fail(t({ id: "admin.enter_name", message: "Enter a name." }));
    if (!isEmail(email)) return fail(t({ id: "admin.enter_valid_login_email", message: "Enter a valid login email." }));
    if (password.length < 10) return fail(t({ id: "admin.password_needs_least_10", message: "The password needs at least 10 characters." }));
    if (await UserQuery.emailTaken(email)) return fail(t({ id: "admin.someone_already_signs_email", message: "Someone already signs in with that email." }));
    await UserMutation.add({
      name: text(form, "name"),
      email,
      password,
      role,
      canCampaign: !!form.get("can_campaign"),
      mailboxIds: form.getAll("mailboxes").map(String),
    });
    return ok(t({ id: "admin.user_added", message: `${text(form, "name")} added.` }));
  },
]);

export const updateUserAction = serverAction([
  adminOnly,
  async (form: FormData): Promise<ActionResult> => {
    const id = text(form, "id");
    const user = await UserQuery.get(id);
    if (!user) return fail(t({ id: "admin.user_no_longer_exists", message: "This user no longer exists." }));
    const isSelf = id === me().id;
    const email = text(form, "email").toLowerCase();
    const password = String(form.get("password") ?? "");
    if (!text(form, "name")) return fail(t({ id: "admin.enter_name", message: "Enter a name." }));
    if (!isEmail(email)) return fail(t({ id: "admin.enter_valid_login_email", message: "Enter a valid login email." }));
    if (password && password.length < 10) return fail(t({ id: "admin.new_password_needs_least", message: "The new password needs at least 10 characters." }));
    const role = (isSelf ? user.role : text(form, "role")) === "admin" ? "admin" : "member";

    // Whoever knew the old password may be signed in or have connected an assistant: both end.
    // Your own password: every session but this one.
    const changed = password ? { hash: await hashPassword(password), keepSession: isSelf ? await currentSessionId(requestInfo.request) : null } : undefined;
    try {
      await UserMutation.save(id, {
        name: text(form, "name"),
        email,
        role,
        canCampaign: !!form.get("can_campaign"),
        mailboxIds: form.getAll("mailboxes").map(String),
        password: changed,
      });
    } catch {
      return fail(t({ id: "admin.someone_else_already_signs", message: "Someone else already signs in with that email." }));
    }
    // A new password also turns off notifications on every device that had them: a lost phone stops showing this mail.
    if (password) await NotificationMutation.removeAllDevices(id);
    return ok(t({ id: "admin.user_saved", message: "User saved." }));
  },
]);

export const deleteUserAction = serverAction([
  adminOnly,
  async (id: string): Promise<ActionResult> => {
    if (id === me().id) return fail(t({ id: "admin.cant_remove_yourself", message: "You can't remove yourself." }));
    await UserMutation.remove(id);
    return ok(t({ id: "admin.user_removed_their_mailboxes", message: "User removed. Their mailboxes and mail are kept." }));
  },
]);

/* ---------- API keys ---------- */

export const createKeyAction = serverAction([
  adminOnly,
  async (form: FormData): Promise<ActionResult<{ name: string; key: string }>> => {
    const name = text(form, "name").slice(0, 80);
    if (!name) return fail(t({ id: "admin.give_key_name_such", message: "Give the key a name, such as the program that uses it." }));
    const [grants, listGrants] = await Promise.all([grantsFromForm(form), listGrantsFromForm(form)]);
    const campaigns = form.get("campaigns") === "on";
    if (!grants.length && !listGrants.length && !campaigns) return fail(t({ id: "admin.tick_one_box", message: "Tick at least one box: on a mailbox, on a list, or Campaigns." }));
    // The key goes back in the action result only, never into a URL or the page.
    const key = await ApiKeyMutation.add({ name, grants, listGrants, campaigns, userId: me().id });
    return ok(t({ id: "admin.key_created", message: "Key created." }), { data: { name, key } });
  },
]);

/** Changes what an existing key can read, organize and send; programs using it keep the same key. */
export const updateKeyAccessAction = serverAction([
  adminOnly,
  async (id: string, form: FormData): Promise<ActionResult> => {
    if (!(await ApiKeyQuery.isActive(id))) return fail(t({ id: "admin.key_no_longer_exists", message: "This key no longer exists or was revoked." }));
    const [grants, listGrants] = await Promise.all([grantsFromForm(form), listGrantsFromForm(form)]);
    const campaigns = form.get("campaigns") === "on";
    if (!grants.length && !listGrants.length && !campaigns)
      return fail(t({ id: "admin.tick_one_box_or_revoke", message: "Tick at least one box (on a mailbox, on a list, or Campaigns), or revoke the key instead." }));
    await ApiKeyMutation.setGrants(id, grants, listGrants, campaigns);
    return ok(t({ id: "admin.key_access_updated_applies", message: "Key access updated. It applies from the next request." }));
  },
]);

export const revokeKeyAction = serverAction([
  adminOnly,
  async (id: string): Promise<ActionResult> => {
    await ApiKeyMutation.revoke(id);
    return ok(t({ id: "admin.key_revoked_programs_using", message: "Key revoked. Programs using it are refused from now on." }));
  },
]);

/* ---------- Webhooks ---------- */

function readHook(form: FormData): { error: string } | WebhookFields {
  const name = text(form, "name").slice(0, 80);
  const events = form.getAll("events").map(String).filter((e) => EVENTS.some((x) => x.id === e));
  let url: URL | null = null;
  try {
    url = new URL(text(form, "url"));
  } catch {}
  if (!name) return { error: t({ id: "admin.give_webhook_name", message: "Give the webhook a name." }) };
  if (!url || url.protocol !== "https:") return { error: t({ id: "admin.url_must_start_https", message: "The URL must start with https://." }) };
  if (!events.length) return { error: t({ id: "admin.pick_least_one_event", message: "Pick at least one event." }) };
  const mailbox = text(form, "mailbox_id");
  return { name, url: url.toString(), events, mailboxId: mailbox && mailbox !== "all" ? mailbox : null };
}

export const createWebhookAction = serverAction([
  adminOnly,
  async (form: FormData): Promise<ActionResult> => {
    const h = readHook(form);
    if ("error" in h) return fail(h.error);
    if (h.mailboxId && !(await MailboxQuery.exists(h.mailboxId))) return fail(t({ id: "admin.pick_mailbox", message: "Pick a mailbox." }));
    const id = await WebhookMutation.add(h);
    return ok(t({ id: "admin.webhook_added_copy_signing", message: "Webhook added. Copy the signing secret into your receiver." }), { redirect: `/admin/webhooks/${id}` });
  },
]);

export const updateWebhookAction = serverAction([
  adminOnly,
  async (form: FormData): Promise<ActionResult> => {
    const id = text(form, "id");
    const h = readHook(form);
    if ("error" in h) return fail(h.error);
    if (h.mailboxId && !(await MailboxQuery.exists(h.mailboxId))) return fail(t({ id: "admin.pick_mailbox", message: "Pick a mailbox." }));
    await WebhookMutation.save(id, { ...h, active: form.get("active") === "on" });
    return ok(t({ id: "admin.webhook_saved", message: "Webhook saved." }));
  },
]);

export const testWebhookAction = serverAction([
  adminOnly,
  async (id: string): Promise<ActionResult> => {
    const hook = await WebhookQuery.get(id);
    if (!hook) return fail(t({ id: "admin.webhook_no_longer_exists", message: "This webhook no longer exists." }));
    return (await sendTestEvent(hook)) ? ok(t({ id: "admin.test_event_delivered", message: "Test event delivered." })) : fail(t({ id: "admin.test_event_failed_see", message: "Test event failed. See the delivery log." }));
  },
]);

export const retryDeliveryAction = serverAction([
  adminOnly,
  async (hookId: string, deliveryId: string): Promise<ActionResult> => {
    const hook = await WebhookQuery.get(hookId);
    const d = await WebhookQuery.delivery(hookId, deliveryId);
    if (!hook || !d) return fail(t({ id: "admin.delivery_no_longer_exists", message: "This delivery no longer exists." }));
    return (await attemptDelivery({ ...d, attempts: 0 }, hook)) ? ok(t({ id: "admin.delivered", message: "Delivered." })) : fail(t({ id: "admin.still_failing_retried_automatically", message: "Still failing. It's retried automatically." }));
  },
]);

export const rotateSecretAction = serverAction([
  adminOnly,
  async (id: string): Promise<ActionResult> => {
    await WebhookMutation.rotateSecret(id);
    return ok(t({ id: "admin.new_secret_generated_update", message: "New secret generated. Update your receiver." }));
  },
]);

export const deleteWebhookAction = serverAction([
  adminOnly,
  async (id: string): Promise<ActionResult> => {
    await WebhookMutation.remove(id);
    return ok(t({ id: "admin.webhook_deleted", message: "Webhook deleted." }), { redirect: "/admin/api/webhooks" });
  },
]);
