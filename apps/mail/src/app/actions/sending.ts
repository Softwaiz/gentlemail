"use server";

import { serverAction } from "rwsdk/worker";
import { type ActionResult, adminOnly, fail, ok, text } from "@/app/actions/guards";
import { fetchAccount, forgetSes, hasSettingsKey, saveSes, saveSesAccount, SecretBoxError, sesCredentials, SES_REGIONS, SesError } from "@/lib/ses";
import { t } from "@lingui/core/macro";

/*
 * Connecting Amazon SES, which campaigns are sent through. Admins only. The keys are checked with SES before
 * anything is saved, and saved sealed with SETTINGS_KEY; they're never sent back to the browser.
 */

const noSettingsKey = () =>
  t({
    id: "ses.no_settings_key",
    message: "This GentleMail has no SETTINGS_KEY secret, which the SES keys are encrypted with. Whoever runs it sets one (see the docs), then you can connect SES.",
  });

function sesMessage(e: unknown) {
  if (e instanceof SesError) {
    if (e.kind === "keys") return t({ id: "ses.err_keys", message: "AWS didn't accept these keys. Check the access key ID and the secret." });
    if (e.kind === "permission")
      return t({ id: "ses.err_permission", message: "These keys work, but aren't allowed to read the SES account. Give them the policy in the docs (it includes ses:GetAccount)." });
    if (e.kind === "unreachable") return t({ id: "ses.err_unreachable", message: "Amazon SES couldn't be reached. Try again in a moment." });
    console.error("SES", e.status, e.message);
    return t({ id: "ses.err_other", message: "Amazon SES refused the request. Check the region and the keys' permissions." });
  }
  if (e instanceof SecretBoxError) return t({ id: "ses.err_sealed", message: "The saved keys can't be read with this SETTINGS_KEY (it changed). Connect SES again." });
  throw e;
}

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
      await saveSes(creds, account);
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
      const creds = await sesCredentials();
      if (!creds) return fail(t({ id: "ses.not_connected", message: "Amazon SES isn't connected." }));
      await saveSesAccount(await fetchAccount(creds));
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
    await forgetSes();
    return ok(t({ id: "ses.disconnected", message: "Amazon SES is disconnected. The keys are deleted from GentleMail; they still exist at AWS." }));
  },
]);
