"use server";

import { requestInfo, serverAction } from "rwsdk/worker";
import { type ActionResult, adminOnly, fail, ok, signedIn, signedInForMfaSetup, text } from "@/app/actions/guards";
import { appName } from "@/app/components/brand";
import { formatSecret, newTotpSecret, otpauthUri, qrDataUrl, replaceRecoveryCodes, verifySecondFactor } from "@/lib/mfa";
import { NotificationMutation } from "@/data/notifications/mutation";
import { SettingMutation } from "@/data/settings/mutation";
import { UserMutation } from "@/data/users/mutation";
import { UserQuery } from "@/data/users/query";
import { t } from "@lingui/core/macro";

/*
 * Two-step verification: each person's own setup (Security page), and the
 * admin's switch and reset. Codes are always checked on the server.
 */

const me = () => requestInfo.ctx.user!;

/** Step 1: a new secret, shown as a QR code and as text. Not active until a code from it is confirmed. */
export const startMfaSetupAction = serverAction([
  signedInForMfaSetup,
  async (): Promise<ActionResult<{ secret: string; qr: string; uri: string }>> => {
    const user = me();
    if (user.mfa) return fail(t({ id: "mfa.already_on", message: "Two-step verification is already on." }));
    const secret = newTotpSecret();
    await UserMutation.setMfaSecret(user.id, secret);
    const issuer = `${appName()} (${new URL(requestInfo.request.url).hostname})`;
    const uri = otpauthUri(secret, user.email, issuer);
    return ok(undefined, { data: { secret: formatSecret(secret), qr: qrDataUrl(uri), uri } });
  },
]);

/** Step 2: the first code proves the app is set up; two-step turns on and the recovery codes are shown once. */
export const confirmMfaSetupAction = serverAction([
  signedInForMfaSetup,
  async (form: FormData): Promise<ActionResult<{ codes: string[] }>> => {
    const user = me();
    if (user.mfa) return fail(t({ id: "mfa.already_on", message: "Two-step verification is already on." }));
    const check = await verifySecondFactor(user.id, text(form, "code"), { pendingSetup: true });
    if (!check.ok) return fail(t({ id: "mfa.setup_mismatch", message: "That code didn't match. Check the time on your phone is set automatically, then try the newest code." }));
    await UserMutation.turnOnMfa(user.id);
    const codes = await replaceRecoveryCodes(user.id);
    // The page re-renders after this; the panel keeps showing the codes (its state survives) until they're saved.
    return ok(undefined, { data: { codes } });
  },
]);

export const regenerateRecoveryCodesAction = serverAction([
  signedIn,
  async (form: FormData): Promise<ActionResult<{ codes: string[] }>> => {
    const user = me();
    if (!user.mfa) return fail(t({ id: "mfa.turn_on_first", message: "Turn on two-step verification first." }));
    const check = await verifySecondFactor(user.id, text(form, "code"));
    if (!check.ok) return fail(t({ id: "mfa.mismatch", message: "That code didn't match. Use the newest code from your app." }));
    return ok(undefined, { data: { codes: await replaceRecoveryCodes(user.id) } });
  },
]);

export const disableMfaAction = serverAction([
  signedIn,
  async (form: FormData): Promise<ActionResult> => {
    const user = me();
    if (!user.mfa) return ok();
    const check = await verifySecondFactor(user.id, text(form, "code"), { allowRecovery: true });
    if (!check.ok) return fail(t({ id: "mfa.mismatch_recovery", message: "That code didn't match. Use the newest code from your app, or a recovery code." }));
    await UserMutation.turnOffMfa(user.id);
    return ok(t({ id: "mfa.off_done", message: "Two-step verification is off." }));
  },
]);

/* ---------- Admin ---------- */

export const setRequireMfaAction = serverAction([
  adminOnly,
  async (_id: string, on: boolean): Promise<ActionResult> => {
    // Required at once for everyone, this admin included: without their own, they'd be locked out of the page they're on.
    if (on && !me().mfa) return fail(t({ id: "mfa.yours_first", message: "Set up two-step verification for yourself first, then require it for everyone." }));
    await SettingMutation.setMfaRequired(on);
    return ok(
      on
        ? t({ id: "mfa.required_now_others", message: "Two-step verification is now required. People without it set it up the next time they open a page." })
        : t({ id: "mfa.optional_now", message: "Two-step verification is now optional." }),
    );
  },
]);

/** For someone who lost their phone and their recovery codes: turns two-step off and signs them out everywhere. */
export const resetUserMfaAction = serverAction([
  adminOnly,
  async (userId: string): Promise<ActionResult> => {
    if (userId === me().id) return fail(t({ id: "mfa.reset_self", message: "Use your own Security page to change your two-step verification." }));
    const user = await UserQuery.get(userId);
    if (!user) return fail(t({ id: "errors.user_gone", message: "This user no longer exists." }));
    await UserMutation.resetMfa(userId);
    await NotificationMutation.removeAllDevices(userId);
    return ok(
      t({
        id: "mfa.reset_done",
        message: `Two-step verification reset for ${user.name}. They sign in with their password and set it up again; their assistants are disconnected and their devices stop getting notifications.`,
      }),
    );
  },
]);
