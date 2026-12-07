import { SecretBoxError, SesError } from "@/lib/ses";
import { refusedAction } from "@/lib/ses-policy";
import { t } from "@lingui/core/macro";

/* What people are told when Amazon SES (or SNS) refuses, shared by the SES, senders and do-not-send actions. */

export const noSettingsKey = () =>
  t({
    id: "ses.no_settings_key",
    message: "This GentleMail has no SETTINGS_KEY secret, which the SES keys are encrypted with. Whoever runs it sets one (see the docs), then you can connect SES.",
  });

export function sesMessage(e: unknown) {
  if (e instanceof SesError) {
    // What AWS said goes to the Worker's logs, for whoever runs it: never the keys, only the error.
    if (e.kind !== "unreachable") console.error("SES", e.kind, e.status ?? "", e.region, e.message);
    if (e.kind === "keys") return t({ id: "ses.err_keys", message: "AWS didn't accept these keys. Check the access key ID and the secret." });
    if (e.kind === "permission") {
      // A refusal is most often the region (SES is set up in each region on its own), then the policy.
      const action = refusedAction(e.message);
      const region = e.region;
      return action && region
        ? t({
            id: "ses.err_permission_action",
            message: `AWS refused ${action} in ${region}. First check the region: SES is set up separately in each region, and the AWS console shows yours at the top right. If it's right, give the keys the IAM policy shown in Amazon SES → Change keys (How to create the keys).`,
          })
        : t({
            id: "ses.err_permission_region",
            message: "These keys work, but AWS refused this. First check the region: SES is set up separately in each region, and the AWS console shows yours at the top right. If it's right, give the keys the IAM policy shown in Amazon SES → Change keys (How to create the keys).",
          });
    }
    if (e.kind === "unreachable") return t({ id: "ses.err_unreachable", message: "Amazon SES couldn't be reached. Try again in a moment." });
    return t({ id: "ses.err_other", message: "Amazon SES refused the request. Check the region and the keys' permissions." });
  }
  if (e instanceof SecretBoxError) return t({ id: "ses.err_sealed", message: "The saved keys can't be read with this SETTINGS_KEY (it changed). Connect SES again." });
  throw e;
}
