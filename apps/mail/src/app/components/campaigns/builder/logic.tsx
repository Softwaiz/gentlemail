"use client";

import { ArrowDown, ArrowUp, ChevronDown, Code2, Eye, Plus, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { t } from "@lingui/core/macro";
import { Button } from "@/app/components/ui/button";
import { IconButton } from "@/app/components/ui/icon-button";
import { Input } from "@/app/components/ui/input";
import { Textarea } from "@/app/components/ui/textarea";
import { Segmented } from "@/app/components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/app/components/ui/select";
import { type Branch, type Condition, type Logic, NO_VALUE, OPS, type Op, type Rule } from "@/lib/campaigns/document";
import { toLiquid } from "@/lib/campaigns/document/logic";
import { cn } from "@/lib/utils";
import { AroundField, NumberField, TextField } from "./fields";
import { emptyCondition } from "./model";
import { SettingsGroup } from "./settings/group";

/*
 * Logic as blocks (PRD 37, amended): how a condition is built (field, comparison, value; all or any; or written in
 * Liquid), how an If's, a Switch's and a Repeat's branches are set, and "Show if" on any block. The words a branch's
 * tab shows on the canvas are written here too, so the panel and the canvas say the same thing.
 */

const appear = { duration: 0.22, ease: [0.22, 1, 0.36, 1] } as const;

/** A field people can pick: its key (what's written in the condition) and its name. */
export type FieldChoice = { key: string; label: string };

export function opName(op: Op): string {
  switch (op) {
    case "is":
      return t({ id: "builder.op.is", message: "is" });
    case "is_not":
      return t({ id: "builder.op.is_not", message: "is not" });
    case "contains":
      return t({ id: "builder.op.contains", message: "contains" });
    case "empty":
      return t({ id: "builder.op.empty", message: "is empty" });
    case "not_empty":
      return t({ id: "builder.op.not_empty", message: "is not empty" });
    case "gt":
      return t({ id: "builder.op.gt", message: "is more than" });
    case "lt":
      return t({ id: "builder.op.lt", message: "is less than" });
    case "gte":
      return t({ id: "builder.op.gte", message: "is at least" });
    case "lte":
      return t({ id: "builder.op.lte", message: "is at most" });
  }
}

/** A condition in words: "plan is pro and city is not empty". Fields are shown by their key, as written in texts. */
export function conditionText(c: Condition | undefined): string {
  if (!c) return "";
  if (c.liquid) return c.liquid;
  const parts = c.rules.filter((r) => r.field).map((r) => (NO_VALUE.includes(r.op) ? `${r.field} ${opName(r.op)}` : `${r.field} ${opName(r.op)} ${r.value.trim() || "…"}`));
  if (!parts.length) return "…";
  return parts.join(c.match === "any" ? ` ${t({ id: "builder.cond.or", message: "or" })} ` : ` ${t({ id: "builder.cond.and", message: "and" })} `);
}

/** What a branch's tab says: "If plan is pro", "Else if …", "Else"; "Case pro, team", "Default"; "Each order", "No orders". */
export function branchLabel(l: Logic, b: Branch, i: number): string {
  if (l.type === "If") {
    if (b.else) return t({ id: "builder.branch.else", message: "Else" });
    const what = conditionText(b.when);
    return i === 0 ? t({ id: "builder.branch.if", message: `If ${what}` }) : t({ id: "builder.branch.else_if", message: `Else if ${what}` });
  }
  if (l.type === "Switch") {
    if (b.else) return t({ id: "builder.branch.default", message: "Default" });
    const values = b.values?.length ? b.values.join(", ") : "…";
    return t({ id: "builder.branch.case", message: `Is ${values}` });
  }
  const name = l.props.as;
  return b.else ? t({ id: "builder.branch.empty", message: "If the list is empty" }) : t({ id: "builder.branch.each", message: `Each ${name}` });
}

/* ---------- Picking a field ---------- */

/**
 * A field's path, typed or picked: the lists' fields (and a Repeat's item, inside it) in a menu beside the box. Typing
 * reaches deeper (`address.city`, `order.total`).
 */
function FieldInput({ value, onChange, fields, label, invalid }: { value: string; onChange: (v: string) => void; fields: FieldChoice[]; label: string; invalid?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\s/g, ""))}
        placeholder={t({ id: "builder.cond.field_placeholder", message: "field" })}
        aria-label={label}
        aria-invalid={invalid || undefined}
        spellCheck={false}
        className="h-8 min-w-0 flex-1 font-mono text-xs"
      />
      <Select value="" onValueChange={(v) => onChange(v)}>
        <SelectTrigger aria-label={t({ id: "builder.cond.pick_field", message: "Pick a field" })} className="h-8 w-8 shrink-0 justify-center px-0 [&>svg:last-child]:hidden">
          <ChevronDown className="size-4" />
        </SelectTrigger>
        <SelectContent position="popper" align="end">
          {fields.map((f) => (
            <SelectItem key={f.key} value={f.key}>
              <span className="font-medium">{f.label}</span>
              {f.label !== f.key && <span className="ml-1.5 font-mono text-xs text-muted-foreground">{f.key}</span>}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </span>
  );
}

/* ---------- A condition ---------- */

function RuleRow({ rule, onChange, onRemove, fields, removable }: { rule: Rule; onChange: (r: Rule) => void; onRemove: () => void; fields: FieldChoice[]; removable: boolean }) {
  const reduced = useReducedMotion();
  const needsValue = !NO_VALUE.includes(rule.op);
  return (
    <div className="grid gap-1.5 rounded-lg bg-muted/50 p-2">
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1">
          <FieldInput value={rule.field} onChange={(field) => onChange({ ...rule, field })} fields={fields} label={t({ id: "builder.cond.field", message: "Field" })} invalid={!rule.field} />
        </span>
        {removable && (
          <IconButton size="sm" danger label={t({ id: "builder.cond.remove_rule", message: "Remove this rule" })} onClick={onRemove}>
            <X />
          </IconButton>
        )}
      </div>
      <Select value={rule.op} onValueChange={(op) => onChange({ ...rule, op: op as Op })}>
        <SelectTrigger className="h-8 w-full text-xs" aria-label={t({ id: "builder.cond.op", message: "Comparison" })}>
          {opName(rule.op)}
        </SelectTrigger>
        <SelectContent position="popper">
          {OPS.map((op) => (
            <SelectItem key={op} value={op}>
              {opName(op)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <AnimatePresence initial={false}>
        {needsValue && (
          <motion.div
            key="value"
            initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, height: "auto" }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0, transition: { duration: 0.14 } }}
            transition={appear}
            className="overflow-hidden"
          >
            <Input
              value={rule.value}
              onChange={(e) => onChange({ ...rule, value: e.target.value })}
              placeholder={t({ id: "builder.cond.value", message: "Value" })}
              aria-label={t({ id: "builder.cond.value", message: "Value" })}
              aria-invalid={!rule.value.trim() || undefined}
              className="h-8 text-xs"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * A condition: its rules (all or any of them), each its field, comparison and value; or the same in Liquid, written by
 * hand ("Write it in Liquid" starts from the rules). Rules come and go with their height, as the panel's lists do.
 */
export function ConditionEditor({ value, onChange, fields }: { value: Condition; onChange: (c: Condition) => void; fields: FieldChoice[] }) {
  const reduced = useReducedMotion();
  const liquidId = useId();
  // Keys that stay with their rule while rules are added and removed.
  const keys = useRef<number[]>([]);
  const next = useRef(0);
  while (keys.current.length < value.rules.length) keys.current.push(next.current++);
  keys.current.length = value.rules.length;
  const writing = !!value.liquid;
  const setRule = (i: number, r: Rule) => onChange({ ...value, rules: value.rules.map((x, j) => (j === i ? r : x)) });
  const removeRule = (i: number) => {
    keys.current.splice(i, 1);
    onChange({ ...value, rules: value.rules.filter((_, j) => j !== i) });
  };
  const toLiquidMode = () => onChange({ ...value, liquid: toLiquid(value) || " " });
  return (
    <div className="grid gap-2">
      {!writing && (
        <>
          <AnimatePresence initial={false}>
            {value.rules.length > 1 && (
              <motion.div key="match" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0, transition: { duration: 0.14 } }} transition={appear} className="overflow-hidden">
                <Segmented
                  size="sm"
                  label={t({ id: "builder.cond.match", message: "Which rules" })}
                  value={value.match}
                  onChange={(match) => onChange({ ...value, match })}
                  options={[
                    { value: "all", label: t({ id: "builder.cond.all", message: "All of these" }) },
                    { value: "any", label: t({ id: "builder.cond.any", message: "Any of these" }) },
                  ]}
                  className="w-full [&>button]:flex-1"
                />
              </motion.div>
            )}
          </AnimatePresence>
          <ul className="grid">
            <AnimatePresence initial={false}>
              {value.rules.map((r, i) => (
                <motion.li
                  key={keys.current[i]}
                  layout={!reduced}
                  initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  animate={reduced ? { opacity: 1 } : { opacity: 1, height: "auto" }}
                  exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0, transition: { duration: 0.15 } }}
                  transition={appear}
                  className="overflow-hidden"
                >
                  <div className="pb-2">
                    <RuleRow rule={r} onChange={(x) => setRule(i, x)} onRemove={() => removeRule(i)} fields={fields} removable={value.rules.length > 1} />
                  </div>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            {value.rules.length < 10 && (
              <Button type="button" variant="outline" size="sm" onClick={() => onChange({ ...value, rules: [...value.rules, { field: "", op: "is", value: "" }] })}>
                <Plus /> {t({ id: "builder.cond.add_rule", message: "Rule" })}
              </Button>
            )}
            <Button type="button" variant="ghost" size="sm" onClick={toLiquidMode}>
              <Code2 /> {t({ id: "builder.cond.write_liquid", message: "Write it in Liquid" })}
            </Button>
          </div>
        </>
      )}
      {writing && (
        <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={appear} className="grid gap-1.5">
          <label htmlFor={liquidId} className="text-xs text-muted-foreground">
            {t({ id: "builder.cond.liquid_label", message: "What goes after if, in Liquid" })}
          </label>
          <Textarea
            id={liquidId}
            value={value.liquid.trim() ? value.liquid : ""}
            onChange={(e) => onChange({ ...value, liquid: e.target.value || " " })}
            placeholder={'plan == "pro" and total > 100'}
            rows={2}
            spellCheck={false}
            className="min-h-0 resize-y py-2 font-mono text-xs"
          />
          <Button type="button" variant="ghost" size="sm" className="justify-self-start" onClick={() => onChange({ ...value, liquid: "", rules: value.rules.length ? value.rules : emptyCondition().rules })}>
            {t({ id: "builder.cond.back_to_rules", message: "Back to rules" })}
          </Button>
        </motion.div>
      )}
    </div>
  );
}

/* ---------- A Switch's values ---------- */

/** A case's values, typed with commas between them: "pro, team". Kept as typed until the box is left. */
function ValuesInput({ values, onChange, invalid }: { values: string[]; onChange: (v: string[]) => void; invalid?: boolean }) {
  const [draft, setDraft] = useState(values.join(", "));
  const typing = useRef(false);
  useEffect(() => {
    if (!typing.current) setDraft(values.join(", "));
  }, [values]);
  const parse = (s: string) => [...new Set(s.split(",").map((v) => v.trim()).filter(Boolean))].slice(0, 20);
  return (
    <Input
      value={draft}
      onChange={(e) => {
        typing.current = true;
        setDraft(e.target.value);
        onChange(parse(e.target.value));
      }}
      onBlur={() => {
        typing.current = false;
        setDraft(parse(draft).join(", "));
      }}
      placeholder={t({ id: "builder.case.values_placeholder", message: "pro, team" })}
      aria-label={t({ id: "builder.case.values", message: "Values, with commas between them" })}
      aria-invalid={invalid || undefined}
      className="h-8 text-xs"
    />
  );
}

/* ---------- A logic block's settings ---------- */

export type LogicActions = {
  /** The branch shown on the canvas. */
  open: string;
  onOpen: (branch: string) => void;
  onBranch: (branch: string, patch: { when?: Condition; values?: string[] }) => void;
  onAdd: () => void;
  onAddElse: () => void;
  onRemove: (branch: string) => void;
  onMove: (branch: string, by: -1 | 1) => void;
  onProps: (patch: Record<string, unknown>) => void;
};

/** One branch in the panel: its name (a click opens it on the canvas), moved, removed, and what decides it. */
function BranchCard({ title, open, onOpen, onUp, onDown, onRemove, children }: { title: string; open: boolean; onOpen: () => void; onUp?: () => void; onDown?: () => void; onRemove?: () => void; children?: ReactNode }) {
  return (
    <div className={cn("relative grid gap-2 rounded-xl p-2 transition-colors", open ? "bg-violet/[0.07]" : "bg-foreground/[0.03]")}>
      {open && <motion.span layoutId="branch-open" className="pointer-events-none absolute inset-0 rounded-xl ring-2 ring-violet/60" transition={{ type: "spring", duration: 0.3, bounce: 0.1 }} />}
      <div className="relative flex items-center gap-0.5">
        <button
          type="button"
          onClick={onOpen}
          aria-pressed={open}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 py-1 text-left text-sm font-medium outline-none transition-colors hover:text-violet focus-visible:ring-2 focus-visible:ring-violet active:opacity-70"
        >
          <Eye className={cn("size-3.5 shrink-0 transition-opacity", open ? "text-violet opacity-100" : "opacity-40")} />
          <span className="truncate">{title}</span>
        </button>
        {onUp && (
          <IconButton size="sm" label={t({ id: "builder.move_up", message: "Move up" })} onClick={onUp}>
            <ArrowUp />
          </IconButton>
        )}
        {onDown && (
          <IconButton size="sm" label={t({ id: "builder.move_down", message: "Move down" })} onClick={onDown}>
            <ArrowDown />
          </IconButton>
        )}
        {onRemove && (
          <IconButton size="sm" danger label={t({ id: "builder.branch.remove", message: "Remove this branch and its blocks" })} onClick={onRemove}>
            <X />
          </IconButton>
        )}
      </div>
      {children && <div className="relative">{children}</div>}
    </div>
  );
}

const listMotion = { initial: { opacity: 0, height: 0 }, animate: { opacity: 1, height: "auto" }, exit: { opacity: 0, height: 0, transition: { duration: 0.15 } }, transition: appear } as const;

/** An If's, a Switch's or a Repeat's settings: its branches and what decides each, and its space around. */
export function LogicFields({ block, fields, a }: { block: Logic; fields: FieldChoice[]; a: LogicActions }) {
  const reduced = useReducedMotion();
  const bs = block.props.branches;
  const conditional = bs.filter((b) => !b.else);
  const branches = (body: (b: Branch, i: number) => ReactNode) => (
    <ul className="grid">
      <AnimatePresence initial={false}>
        {bs.map((b, i) => {
          const k = conditional.indexOf(b);
          const movable = !b.else && block.type !== "Repeat";
          return (
            <motion.li key={b.id} layout={!reduced} {...(reduced ? {} : listMotion)} className="overflow-hidden">
              <div className="pb-2">
                <BranchCard
                  title={branchLabel(block, b, i)}
                  open={a.open === b.id}
                  onOpen={() => a.onOpen(b.id)}
                  onUp={movable && k > 0 ? () => a.onMove(b.id, -1) : undefined}
                  onDown={movable && k < conditional.length - 1 ? () => a.onMove(b.id, 1) : undefined}
                  onRemove={block.type !== "Repeat" && (b.else || conditional.length > 1) ? () => a.onRemove(b.id) : undefined}
                >
                  {body(b, i)}
                </BranchCard>
              </div>
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ul>
  );
  const hasElse = bs.some((b) => b.else);
  const adders = (addLabel: string, elseLabel: string) => (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" size="sm" onClick={a.onAdd}>
        <Plus /> {addLabel}
      </Button>
      {!hasElse && (
        <Button type="button" variant="outline" size="sm" onClick={a.onAddElse}>
          <Plus /> {elseLabel}
        </Button>
      )}
    </div>
  );

  if (block.type === "If")
    return (
      <>
        <SettingsGroup title={t({ id: "builder.logic.branches", message: "Branches" })}>
          <p className="text-xs text-muted-foreground">{t({ id: "builder.logic.if_hint", message: "Each person gets the first branch whose condition holds, else the Else. Drop blocks into a branch on the canvas." })}</p>
          {branches((b) => (b.else ? null : <ConditionEditor value={b.when ?? emptyCondition()} onChange={(when) => a.onBranch(b.id, { when })} fields={fields} />))}
          {adders(t({ id: "builder.logic.add_else_if", message: "Else if" }), t({ id: "builder.logic.add_else", message: "Else" }))}
        </SettingsGroup>
        <SettingsGroup title={t({ id: "builder.space_around", message: "Space around" })}>
          <AroundField above={block.props.above} below={block.props.below} onChange={(v) => a.onProps(v)} />
        </SettingsGroup>
      </>
    );

  if (block.type === "Switch")
    return (
      <>
        <SettingsGroup title={t({ id: "builder.logic.switch_on", message: "Depending on" })}>
          <FieldInput value={block.props.field} onChange={(field) => a.onProps({ field })} fields={fields} label={t({ id: "builder.logic.switch_field", message: "Field" })} invalid={!block.props.field} />
          <p className="text-xs text-muted-foreground">{t({ id: "builder.logic.switch_hint", message: "Each person gets the case their value is in, else the Default." })}</p>
        </SettingsGroup>
        <SettingsGroup title={t({ id: "builder.logic.cases", message: "Cases" })}>
          {branches((b) => (b.else ? null : <ValuesInput values={b.values ?? []} onChange={(values) => a.onBranch(b.id, { values })} invalid={!b.values?.length} />))}
          {adders(t({ id: "builder.logic.add_case", message: "Case" }), t({ id: "builder.logic.add_default", message: "Default" }))}
        </SettingsGroup>
        <SettingsGroup title={t({ id: "builder.space_around", message: "Space around" })}>
          <AroundField above={block.props.above} below={block.props.below} onChange={(v) => a.onProps(v)} />
        </SettingsGroup>
      </>
    );

  const example = `{{ ${block.props.as}.name }}`;
  return (
    <>
      <SettingsGroup title={t({ id: "builder.logic.repeat_over", message: "For each item of" })}>
        <FieldInput value={block.props.list} onChange={(list) => a.onProps({ list })} fields={fields} label={t({ id: "builder.logic.repeat_list", message: "List" })} invalid={!block.props.list} />
        <TextField label={t({ id: "builder.logic.repeat_as", message: "Call each item" })} value={block.props.as} onChange={(as) => a.onProps({ as: as.replace(/[^\w]/g, "") })} />
        <NumberField label={t({ id: "builder.logic.repeat_limit", message: "At most (0 for all)" })} value={block.props.limit} onChange={(limit) => a.onProps({ limit })} min={0} max={1000} unit="" />
        <p className="text-xs text-muted-foreground">{t({ id: "builder.logic.repeat_hint", message: `The blocks in Each are drawn once per item. In their words, write ${example} for the item's details; the canvas shows the first.` })}</p>
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.logic.branches", message: "Branches" })}>{branches(() => null)}</SettingsGroup>
      <SettingsGroup title={t({ id: "builder.space_around", message: "Space around" })}>
        <AroundField above={block.props.above} below={block.props.below} onChange={(v) => a.onProps(v)} />
      </SettingsGroup>
    </>
  );
}

/* ---------- Show if, on any block ---------- */

/** A block's own condition: added, set, taken away. The block stays in the layout; whoever it doesn't hold for doesn't get it. */
export function ShowIfGroup({ when, onChange, fields }: { when: Condition | undefined; onChange: (c: Condition | null) => void; fields: FieldChoice[] }) {
  const reduced = useReducedMotion();
  return (
    <SettingsGroup title={t({ id: "builder.show_if", message: "Show if" })}>
      <AnimatePresence initial={false} mode="popLayout">
        {when ? (
          <motion.div
            key="on"
            initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, height: "auto" }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0, transition: { duration: 0.15 } }}
            transition={appear}
            className="grid gap-2 overflow-hidden"
          >
            <ConditionEditor value={when} onChange={onChange} fields={fields} />
            <Button type="button" variant="ghost-destructive" size="sm" className="justify-self-start" onClick={() => onChange(null)}>
              <X /> {t({ id: "builder.show_if_remove", message: "Show it to everyone" })}
            </Button>
          </motion.div>
        ) : (
          <motion.div key="off" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={appear} className="grid gap-2">
            <p className="text-xs text-muted-foreground">{t({ id: "builder.show_if_hint", message: "Everyone gets this block. Add a condition to show it only to some people." })}</p>
            <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => onChange(emptyCondition())}>
              <Plus /> {t({ id: "builder.show_if_add", message: "Condition" })}
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
    </SettingsGroup>
  );
}
