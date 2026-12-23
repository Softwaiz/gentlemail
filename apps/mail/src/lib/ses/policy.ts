/*
 * The IAM policy GentleMail's SES keys need: everything it asks AWS for, nothing more. Shown on Campaigns → Settings
 * (with Copy) and in the docs (Sending campaigns → Create keys for GentleMail); a test checks the two are the same.
 */
export const SES_IAM_POLICY = {
  Version: "2012-10-17",
  Statement: [
    {
      Sid: "Ses",
      Effect: "Allow",
      Action: [
        "ses:GetAccount",
        "ses:CreateEmailIdentity",
        "ses:GetEmailIdentity",
        "ses:DeleteEmailIdentity",
        "ses:PutEmailIdentityMailFromAttributes",
        "ses:CreateConfigurationSet",
        "ses:CreateConfigurationSetEventDestination",
        "ses:UpdateConfigurationSetEventDestination",
        "ses:SendEmail",
        "ses:SendRawEmail",
      ],
      Resource: "*",
    },
    {
      Sid: "BounceReports",
      Effect: "Allow",
      Action: ["sns:CreateTopic", "sns:SetTopicAttributes", "sns:Subscribe"],
      Resource: "arn:aws:sns:*:*:gentlemail-*",
    },
  ],
};

export const SES_IAM_POLICY_JSON = JSON.stringify(SES_IAM_POLICY, null, 2);

/** Where the steps are explained in full. */
export const SES_KEYS_DOCS = "https://gentlemail.dev/docs/guides/sending/#create-keys-for-gentlemail";

/** The action AWS refused, from its error ("… is not authorized to perform: ses:GetAccount on resource …"), or "". */
export const refusedAction = (message: string) => /perform:\s*([a-z0-9-]+:[A-Za-z0-9]+)/.exec(message)?.[1] ?? "";
