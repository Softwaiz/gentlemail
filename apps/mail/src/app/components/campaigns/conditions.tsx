"use client";

import { Plus, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useRef, useState } from "react";
import type { Option } from "@/app/components/form-select";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/components/ui/select";
import { Hint } from "@/app/components/ui/tooltip";
import { type Condition, EMAIL, type Field, LANGUAGE, MAX_CONDITIONS, NO_VALUE, OPERATORS, type Operator, kindOf } from "@/lib/campaigns/conditions";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/*
 * Segments (PRD 19): "Only people where…", under the campaign's lists. Each row is [what] [how] [value]; all of them
 * must match. The rows go with the form as JSON in `conditions`; the server checks them again.
 */

type Row = { id: number; field: string; op: Operator; value: string };

export type CampaignConditionsProps = {
  /** The fields of the lists chosen now. */
  fields: Field[];
  languages: Option[];
  initial: Condition[];
  disabled?: boolean;
  /** Called after each change, with the conditions as they'll be saved. */
  onChange?: (conditions: Condition[]) => void;
};

const toCondition = (r: Row): Condition => ({ field: r.field, op: r.op, value: r.op === "one_of" ? r.value.split(",").map((v) => v.trim()).filter(Boolean) : r.value });

export function CampaignConditions({ fields, languages, initial, disabled, onChange }: CampaignConditionsProps) {
  const reduce = useReducedMotion();
  const next = useRef(initial.length);
  const [rows, setRows] = useState<Row[]>(() =>
    initial.map((c, i) => ({ id: i, field: c.field, op: c.op, value: Array.isArray(c.value) ? c.value.join(", ") : c.value })),
  );

  const what: Option[] = [
    ...fields.map((f) => ({ value: f.key, label: f.label || f.key })),
    { value: LANGUAGE, label: t({ id: "segments.language", message: "Language" }) },
    { value: EMAIL, label: t({ id: "segments.email", message: "Email" }) },
  ];
  const opLabel: Record<Operator, string> = {
    is: t({ id: "segments.op_is", message: "is" }),
    is_not: t({ id: "segments.op_is_not", message: "isn't" }),
    one_of: t({ id: "segments.op_one_of", message: "is one of" }),
    contains: t({ id: "segments.op_contains", message: "contains" }),
    empty: t({ id: "segments.op_empty", message: "is empty" }),
    not_empty: t({ id: "segments.op_not_empty", message: "isn't empty" }),
    more: t({ id: "segments.op_more", message: "is more than" }),
    less: t({ id: "segments.op_less", message: "is less than" }),
    before: t({ id: "segments.op_before", message: "is before" }),
    after: t({ id: "segments.op_after", message: "is after" }),
    ends_with: t({ id: "segments.op_ends_with", message: "ends with" }),
    not_ends_with: t({ id: "segments.op_not_ends_with", message: "doesn't end with" }),
  };

  const change = (rs: Row[]) => {
    setRows(rs);
    onChange?.(rs.map(toCondition));
  };
  const update = (id: number, patch: Partial<Row>) => change(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const add = () => {
    const field = what[0].value;
    const kind = kindOf(field, fields) ?? "text";
    change([...rows, { id: next.current++, field, op: OPERATORS[kind][0], value: "" }]);
  };

  return (
    <fieldset className="grid gap-2 outline-none" disabled={disabled} data-goto="conditions" tabIndex={-1}>
      <legend className="mb-1.5 text-sm font-medium">{t({ id: "segments.title", message: "Only people where…" })}</legend>
      <input type="hidden" name="conditions" value={JSON.stringify(rows.map(toCondition))} />
      {rows.length === 0 && <p className="text-sm text-muted-foreground">{t({ id: "segments.everyone", message: "Everyone on these lists." })}</p>}
      <ul className="grid gap-2">
        <AnimatePresence initial={false}>
          {rows.map((r, i) => {
            const kind = kindOf(r.field, fields);
            const gone = !kind;
            const valueLabel = t({ id: "segments.value", message: "Value" });
            return (
              <motion.li
                key={r.id}
                layout={!reduce}
                initial={reduce ? false : { opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0, marginTop: -8 }}
                transition={{ duration: 0.16 }}
                className="grid gap-1"
                data-testid="condition"
              >
                {i > 0 && <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t({ id: "segments.and", message: "and" })}</span>}
                <div className={cn("grid grid-cols-[minmax(0,1fr)_auto] gap-2 rounded-md border p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto]", gone && "border-dashed")}>
                  {gone ? (
                    <p className="col-span-1 self-center text-sm sm:col-span-3">
                      <span className="text-muted-foreground line-through">
                        {r.field} {opLabel[r.op]} {r.value}
                      </span>{" "}
                      <span className="text-muted-foreground">· {t({ id: "segments.gone", message: "This field isn't on these lists: remove this condition to send." })}</span>
                    </p>
                  ) : (
                    <>
                      <Select
                        value={r.field}
                        disabled={disabled}
                        onValueChange={(field) => {
                          const k = kindOf(field, fields) ?? "text";
                          update(r.id, { field, op: OPERATORS[k].includes(r.op) && k === kind ? r.op : OPERATORS[k][0], value: k === kind ? r.value : "" });
                        }}
                      >
                        <SelectTrigger className="w-full min-w-0 max-sm:col-span-1" aria-label={t({ id: "segments.what", message: "Field" })}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {what.map((o) => (
                            <SelectItem key={o.value} value={o.value}>
                              {o.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Select value={r.op} disabled={disabled} onValueChange={(op) => update(r.id, { op: op as Operator })}>
                        <SelectTrigger className="w-full min-w-0 max-sm:order-3 max-sm:col-span-1" aria-label={t({ id: "segments.how", message: "Comparison" })}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {OPERATORS[kind].map((op) => (
                            <SelectItem key={op} value={op}>
                              {opLabel[op]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <div className="min-w-0 max-sm:order-4 max-sm:col-span-2">
                        {NO_VALUE.includes(r.op) ? null : kind === "language" ? (
                          <Select value={r.value || undefined} disabled={disabled} onValueChange={(value) => update(r.id, { value })}>
                            <SelectTrigger className="w-full min-w-0" aria-label={valueLabel}>
                              <SelectValue placeholder={t({ id: "segments.choose_language", message: "Choose a language" })} />
                            </SelectTrigger>
                            <SelectContent>
                              {languages.map((o) => (
                                <SelectItem key={o.value} value={o.value}>
                                  {o.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <Input
                            aria-label={valueLabel}
                            value={r.value}
                            disabled={disabled}
                            type={kind === "date" ? "date" : "text"}
                            inputMode={kind === "number" ? "decimal" : undefined}
                            maxLength={r.op === "one_of" ? 2000 : 200}
                            placeholder={
                              r.op === "one_of"
                                ? t({ id: "segments.one_of_placeholder", message: "pro, team" })
                                : kind === "email"
                                  ? r.op === "is" || r.op === "is_not"
                                    ? "anna@example.com"
                                    : r.op === "contains"
                                      ? "billing@"
                                      : "@example.com"
                                  : kind === "number"
                                    ? "10"
                                    : ""
                            }
                            onChange={(e) => update(r.id, { value: e.target.value })}
                          />
                        )}
                      </div>
                    </>
                  )}
                  {!disabled && (
                    <Hint label={t({ id: "segments.remove", message: "Remove this condition" })}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="self-center text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:text-destructive max-sm:order-2"
                        aria-label={t({ id: "segments.remove", message: "Remove this condition" })}
                        onClick={() => change(rows.filter((x) => x.id !== r.id))}
                      >
                        <X />
                      </Button>
                    </Hint>
                  )}
                </div>
                {r.op === "one_of" && !gone && <p className="text-xs text-muted-foreground">{t({ id: "segments.one_of_hint", message: "Separate the values with commas." })}</p>}
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
      {!disabled && rows.length < MAX_CONDITIONS && (
        <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={add}>
          <Plus /> {t({ id: "segments.add", message: "Condition" })}
        </Button>
      )}
    </fieldset>
  );
}
