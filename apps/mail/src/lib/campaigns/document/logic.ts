/*
 * Logic as blocks (PRD 37, amended): which branch of an If or a Switch a person gets, what a Repeat goes through, and
 * whether a block's own "Show if" holds. Rules are compared here with the interpreter's own reading of values (empty
 * is false, numbers compared as numbers), so a rule and the same `{% if %}` in a text agree; a condition written in
 * Liquid goes through the interpreter itself. Pure, like the renderer: the tests, the builder and the engine run it.
 */
import { TooBig, asNumber, holds, isTruthy, show, valueAt } from "../liquid.ts";
import { type Person, scopeOf } from "../render.ts";
import { type Block, type Branch, type Condition, type EmailDocument, type IfBlock, type Item, type Logic, type Op, type Piece, type RepeatBlock, type Rule, type SwitchBlock, NO_VALUE, OPS, isLogic } from "./index.ts";

/** Past this many blocks once Repeats are drawn, one person's email is more than any inbox takes: TooBig, as for text. */
export const MAX_DRAWN = 50_000;

/** Two values as Liquid's == sees them: numbers as numbers, otherwise their text, spaces at the ends ignored. */
function same(a: unknown, b: string): boolean {
  const x = asNumber(a);
  const y = asNumber(b);
  if (x !== null && y !== null) return x === y;
  return show(a).trim() === b.trim();
}

/** -1, 0 or 1: numbers as numbers, anything else by its text (ISO dates compare right). Null when there's nothing to compare. */
function order(a: unknown, b: string): number | null {
  if (a === null || a === undefined || (typeof a === "string" && !a.trim())) return null;
  const x = asNumber(a);
  const y = asNumber(b);
  if (x !== null && y !== null) return Math.sign(x - y);
  const s = show(a).trim();
  return s < b.trim() ? -1 : s > b.trim() ? 1 : 0;
}

/** Whether one rule holds for this scope. An unfinished rule (no field, or no value where it needs one) never does. */
export function ruleHolds(r: Rule, scope: Record<string, unknown>): boolean {
  if (!r.field) return false;
  const v = valueAt(scope, r.field);
  if (r.op === "empty") return !isTruthy(v);
  if (r.op === "not_empty") return isTruthy(v);
  if (!r.value.trim()) return false;
  switch (r.op) {
    case "is":
      return same(v, r.value);
    case "is_not":
      return !same(v, r.value);
    case "contains":
      return Array.isArray(v) ? v.some((x) => same(x, r.value)) : show(v).includes(r.value.trim());
    default: {
      const o = order(v, r.value);
      if (o === null) return false;
      return r.op === "gt" ? o > 0 : r.op === "lt" ? o < 0 : r.op === "gte" ? o >= 0 : o <= 0;
    }
  }
}

/** Whether a condition holds for a person. One with no rules (and no Liquid) doesn't: nobody gets an unfinished branch. */
export function conditionHolds(c: Condition, person: Person, scope = scopeOf(person)): boolean {
  if (c.liquid) return holds(c.liquid, scope, { language: person.language ?? undefined });
  if (!c.rules.length) return false;
  return c.match === "any" ? c.rules.some((r) => ruleHolds(r, scope)) : c.rules.every((r) => ruleHolds(r, scope));
}

/** The branch of an If or a Switch this person gets: the first that holds, else the Else (or Default), else none. */
export function branchFor(l: IfBlock | SwitchBlock, person: Person): Branch | null {
  const scope = scopeOf(person);
  const otherwise = l.props.branches.find((b) => b.else) ?? null;
  if (l.type === "If") return l.props.branches.find((b) => !b.else && b.when && conditionHolds(b.when, person, scope)) ?? otherwise;
  if (!l.props.field) return otherwise;
  const v = valueAt(scope, l.props.field);
  return l.props.branches.find((b) => !b.else && (b.values ?? []).some((x) => same(v, x))) ?? otherwise;
}

/** What a Repeat goes through for this person: their list at its path, up to its limit. Anything but a list is nothing. */
export function repeatItems(r: RepeatBlock, person: Person): unknown[] {
  if (!r.props.list) return [];
  const v = valueAt(scopeOf(person), r.props.list);
  if (!Array.isArray(v)) return [];
  return r.props.limit ? v.slice(0, r.props.limit) : v;
}

/** A person as one turn of a Repeat sees them: the item under its name, and `forloop` as Liquid's. */
export function withItem(person: Person, name: string, item: unknown, i: number, length: number): Person {
  const forloop = { index: i + 1, index0: i, rindex: length - i, rindex0: length - i - 1, first: i === 0, last: i === length - 1, length };
  return { ...person, fields: { ...person.fields, [name]: item, forloop } };
}

/** The branch the builder opens first on a logic block for this person: the one they get, else the first. */
export function openFor(l: Logic, person: Person): Branch {
  if (l.type === "Repeat") return repeatItems(l, person).length ? l.props.branches[0] : l.props.branches[1];
  return branchFor(l, person) ?? l.props.branches[0];
}

/**
 * A document as one person gets it: each logic block replaced by what it gives them, blocks whose "Show if" doesn't
 * hold left out. Blocks inside a Repeat are drawn once per item (copies, same ids); `people` says which person each
 * copy is filled for (the item under its name). Throws TooBig past MAX_DRAWN blocks.
 */
export function resolve(doc: EmailDocument, person: Person): { document: EmailDocument; people: WeakMap<object, Person> } {
  const people = new WeakMap<object, Person>();
  let drawn = 0;
  const list = (items: Item[], who: Person): Item[] => items.flatMap((it) => one(it, who));
  const one = (it: Item, who: Person): Item[] => {
    const own = (it.props as { when?: Condition }).when;
    if (own && !conditionHolds(own, who)) return [];
    if (isLogic(it)) {
      if (it.type === "Repeat") {
        const items = repeatItems(it, who);
        if (!items.length) return list(it.props.branches[1]?.content ?? [], who);
        return items.flatMap((x, i) => list(it.props.branches[0].content, withItem(who, it.props.as, x, i, items.length)));
      }
      const b = branchFor(it, who);
      return b ? list(b.content, who) : [];
    }
    if (++drawn > MAX_DRAWN) throw new TooBig("output");
    if (it.type === "Row") {
      const q = it.props;
      const copy = { ...it, props: { ...q, one: list(q.one, who) as Piece[], two: list(q.two, who) as Piece[], three: list(q.three, who) as Piece[], four: list(q.four, who) as Piece[] } };
      people.set(copy, who);
      return [copy];
    }
    const copy = { ...it } as Block;
    people.set(copy, who);
    return [copy];
  };
  return { document: { root: doc.root, content: list(doc.content, person) }, people };
}

/* ---------- Conditions as people read them, and as Liquid ---------- */

const quote = (v: string) => (v.includes('"') ? `'${v.replace(/'/g, "")}'` : `"${v}"`);
const literal = (v: string) => (/^-?\d+(\.\d+)?$/.test(v.trim()) ? v.trim() : quote(v));
const LIQUID_OP: Record<Exclude<Op, "empty" | "not_empty">, string> = { is: "==", is_not: "!=", contains: "contains", gt: ">", lt: "<", gte: ">=", lte: "<=" };

/** A condition's rules as one Liquid expression (what "Write it in Liquid" starts from). Unfinished rules are left out. */
export function toLiquid(c: Condition): string {
  if (c.liquid) return c.liquid;
  const parts = c.rules
    .filter((r) => r.field && (NO_VALUE.includes(r.op) || r.value.trim()))
    .map((r) => (r.op === "empty" ? `${r.field} == blank` : r.op === "not_empty" ? `${r.field} != blank` : `${r.field} ${LIQUID_OP[r.op]} ${literal(r.value)}`));
  return parts.join(c.match === "any" ? " or " : " and ");
}

export { OPS };
