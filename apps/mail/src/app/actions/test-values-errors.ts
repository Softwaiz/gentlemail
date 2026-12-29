import { t } from "@lingui/core/macro";

/*
 * Why test values can't be kept or sent, in the person's language (PRD 37, amendment 2). Not a server function file:
 * the functions that check values call it.
 */
export function valuesError(error: "not_object" | "too_big" | "too_deep"): string {
  if (error === "too_big") return t({ id: "builder.test_values.too_big", message: "Test values are kept up to 64 KB: remove some." });
  if (error === "too_deep") return t({ id: "builder.test_values.too_deep", message: "Values can be nested 8 levels deep at most." });
  return t({ id: "builder.test_values.not_object", message: "These values can't be read: they must be a JSON object." });
}
