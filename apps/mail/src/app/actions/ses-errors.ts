import { SecretBoxError, SesError } from "@/lib/ses";
import { t } from "@lingui/core/macro";

/* What people are told when Amazon SES (or SNS) refuses, shared by the SES, senders and do-not-send actions. */

export const noSettingsKey = () =>
  t({
    id: "ses.no_settings_key",
    message: "This GentleMail has no SETTINGS_KEY secret, which the SES keys are encrypted with. Whoever runs it sets one (see the docs), then you can connect SES.",
  });

export function sesMessage(e: unknown) {
  if (e instanceof SesError) {
    if (e.kind === "keys") return t({ id: "ses.err_keys", message: "AWS didn't accept these keys. Check the access key ID and the secret." });
    if (e.kind === "permission")
      return t({ id: "ses.err_permission", message: "These keys work, but aren't allowed to do this. Replace their IAM policy with the one in the docs, which has everything GentleMail uses." });
    if (e.kind === "unreachable") return t({ id: "ses.err_unreachable", message: "Amazon SES couldn't be reached. Try again in a moment." });
    console.error("SES", e.status, e.message);
    return t({ id: "ses.err_other", message: "Amazon SES refused the request. Check the region and the keys' permissions." });
  }
  if (e instanceof SecretBoxError) return t({ id: "ses.err_sealed", message: "The saved keys can't be read with this SETTINGS_KEY (it changed). Connect SES again." });
  throw e;
}
