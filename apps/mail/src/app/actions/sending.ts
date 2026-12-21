"use server";

import { waitUntil } from "cloudflare:workers";
import { serverAction } from "rwsdk/worker";
import { type ActionResult, adminOnly, fail, ok, text } from "@/app/actions/guards";
import { baseUrl, eventsProblem } from "@/app/actions/add-sender";
import { noSettingsKey, sesMessage } from "@/app/actions/ses-errors";
import { AdminMutation } from "@/data/admin/mutation";
import { AdminQuery } from "@/data/admin/query";
import { fetchAccount, hasSettingsKey, SES_REGIONS } from "@/lib/ses";
import { changeSesOwner, checkNewDomains, leaveSesEvents, setUpEvents } from "@/lib/senders";
import { awsOwner } from "@/lib/sns";
import { t } from "@lingui/core/macro";

/*
 * Connecting Amazon SES, which campaigns are sent through. Admins only. The keys are checked with SES before
 * anything is saved, and saved sealed with SETTINGS_KEY; they're never sent back to the browser.
 */

/** Checks the keys with SES (GetAccount), then saves them sealed with what SES said. Replaces keys saved before. */
export const connectSesAction = serverAction([
  adminOnly,
  async (form: FormData): Promise<ActionResult> => {
    if (!hasSettingsKey()) return fail(noSettingsKey());
    const creds = { accessKeyId: text(form, "access_key_id"), secretAccessKey: text(form, "secret_access_key"), region: text(form, "region") };
    if (!/^[A-Z0-9]{16,128}$/.test(creds.accessKeyId)) return fail(t({ id: "ses.bad_key_id", message: "An access key ID is letters and digits, such as AKIA…" }));
    if (!creds.secretAccessKey || /\s/.test(creds.secretAccessKey)) return fail(t({ id: "ses.bad_secret", message: "Paste the secret access key that goes with it." }));
    if (!(SES_REGIONS as readonly string[]).includes(creds.region)) return fail(t({ id: "ses.bad_region", message: "Choose the region your SES account is in." }));
    try {
      const account = await fetchAccount(creds);
      // In one step with the new keys, so nothing goes out on what was true of another account.
      const { moved, changes } = await changeSesOwner(await awsOwner(creds));
      await AdminMutation.saveSes(creds, account, changes);
      // Also when an earlier try saved the keys but couldn't set the reports up.
      const events = await AdminQuery.sesEvents();
      const problem = events && (moved || events.lost) ? await setUpEvents(creds, baseUrl()).then(() => null, eventsProblem) : null;
      // After the set-up, so the questions don't use up the rate SES allows it.
      if (moved) waitUntil(checkNewDomains(creds));
      if (problem) return ok(t({ id: "ses.connected_no_events", message: `Amazon SES is connected. Bounce reports aren't set up: ${problem}` }));
      return ok(
        account.production
          ? t({ id: "ses.connected", message: "Amazon SES is connected." })
          : t({ id: "ses.connected_sandbox", message: "Amazon SES is connected, in the sandbox: ask AWS for production access before sending campaigns." }),
      );
    } catch (e) {
      return fail(sesMessage(e));
    }
  },
]);

/** Asks SES again (quota, rate, sandbox), with the saved keys. */
export const refreshSesAction = serverAction([
  adminOnly,
  async (): Promise<ActionResult> => {
    try {
      const creds = await AdminQuery.sesCredentials();
      if (!creds) return fail(t({ id: "ses.not_connected", message: "Amazon SES isn't connected." }));
      await AdminMutation.saveSesAccount(await fetchAccount(creds));
      return ok(t({ id: "ses.checked", message: "Checked with Amazon SES." }));
    } catch (e) {
      return fail(sesMessage(e));
    }
  },
]);

/** Forgets the keys and what SES said. Nothing is changed at AWS. */
export const disconnectSesAction = serverAction([
  adminOnly,
  async (): Promise<ActionResult> => {
    await AdminMutation.forgetSes(leaveSesEvents());
    return ok(t({ id: "ses.disconnected", message: "Amazon SES is disconnected. The keys are deleted from GentleMail; they still exist at AWS." }));
  },
]);
