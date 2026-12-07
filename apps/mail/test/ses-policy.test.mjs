/*
 * The IAM policy SES keys need is shown on Campaigns → Settings and in the docs: the two must be the same, or someone
 * would paste one that's missing what GentleMail asks AWS for.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SES_IAM_POLICY, refusedAction } from "../src/lib/ses-policy.ts";

test("the docs show the same policy as the app", () => {
  const page = readFileSync(new URL("../../docs/src/content/docs/guides/sending.md", import.meta.url), "utf8");
  const block = /## Create keys for GentleMail[\s\S]*?```json\n([\s\S]*?)```/.exec(page)?.[1];
  assert.ok(block, "a JSON block under Create keys for GentleMail");
  assert.deepEqual(JSON.parse(block), SES_IAM_POLICY);
});

test("what AWS refused is read from its message", () => {
  assert.equal(refusedAction("User: arn:aws:iam::1:user/g is not authorized to perform: ses:GetAccount on resource: *"), "ses:GetAccount");
  assert.equal(refusedAction("User: x is not authorized to perform: sns:CreateTopic on resource: arn:aws:sns:eu-west-1:1:gentlemail-x"), "sns:CreateTopic");
  assert.equal(refusedAction("The security token included in the request is invalid."), "");
});
