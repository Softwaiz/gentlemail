/* Finds what a source file asks the database, for data-guard.test.mjs. */
import { parseSync } from "vite";

/** Text that is a statement, or a query inside one, in any case. A word joined by a hyphen is a class name (`radix-select-content`), not SQL. */
const SQL = /(?<![\w-])SELECT(?![\w-])[\s\S]*(?<![\w-])FROM(?![\w-])|\bINSERT( OR \w+)? INTO\b|\bDELETE FROM\b|\bUPDATE \w+ SET\b/i;

/** What reaches the database through Drizzle: drizzle-orm itself, and db.ts or the schema in src/data/, however the path is written. */
const DATABASE_MODULE = /^drizzle-orm(\/|$)|(^|\/)data\/(db|schema)(\/|\.ts$|$)/;

const isNode = (v) => typeof v?.type === "string";
const children = (n) => Object.values(n).flat().filter(isNode);
const isFunction = (n) => /Function/.test(n.type) && !!n.params;
const nameOf = (n) => (n.computed ? n.property.value : n.property.name);
const isMember = (n, name) => n.type === "MemberExpression" && nameOf(n) === name;

/**
 * Everything in `source` that reaches the database, each as its text with spaces collapsed:
 * - the whole SQL of each prepare() and exec();
 * - what that SQL is put together from in the same file: variables, what's pushed or assigned to them, and the calls
 *   that give a parameter its value. What a function returns belongs to that function's file;
 * - SQL kept outside a call;
 * - batch(), and any other use of env.DB (given to a function, renamed);
 * - an import of Drizzle, db.ts or the schema (a query written with Drizzle has no SQL to see), re-exports and import() included.
 *
 * It reads what the SQL says, not when it runs or with what. Not seen, so a change there needs a test of what it does:
 * - the condition that decides whether a piece is added (`if (unread) where.push(…)`) or a statement runs;
 * - the values given to bind();
 * - the access checks before it;
 * - what another file gives a statement (a parameter, or SQL a function in src/lib/ returns).
 */
export function databaseUses(source, file = "file.tsx") {
  const { program, errors } = parseSync(file, source);
  if (errors.length) throw new Error(`${file}: ${errors[0].message}`);
  const text = (n) => source.slice(n.start, n.end).trim().replace(/\s+/g, " ");

  const nodes = [];
  const parent = new Map();
  (function visit(n) {
    nodes.push(n);
    for (const c of children(n)) {
      parent.set(c, n);
      visit(c);
    }
  })(program);
  const scopeOf = (n) => {
    let p = parent.get(n);
    while (p && !isFunction(p)) p = parent.get(p);
    return p ?? program;
  };
  const inside = (n, outer) => n.start >= outer.start && n.end <= outer.end;

  const uses = new Map(); // by node: a piece two statements share is there once
  const covered = [];
  const add = (n, as) => uses.set(n, as);

  /** The names a piece of SQL is made of: not what's given to a function it calls. */
  function names(n) {
    if (n.type === "Identifier") return [n];
    if (n.type === "CallExpression") return names(n.callee);
    if (n.type === "MemberExpression") return [...names(n.object), ...(n.computed ? names(n.property) : [])];
    if (n.type === "Property") return names(n.value);
    return isFunction(n) ? [] : children(n).flatMap(names);
  }

  const followed = new Set();
  function follow(id) {
    const declared = nodes.filter((n) => n.type === "VariableDeclarator" && n.id.name === id.name && inside(id, scopeOf(n)));
    for (const d of declared) {
      if (followed.has(d)) continue;
      followed.add(d);
      const scope = scopeOf(d);
      const parts = d.init ? [[d, d.init]] : [];
      for (const n of nodes) {
        if (!inside(n, scope)) continue;
        if (n.type === "AssignmentExpression" && n.left.name === id.name) parts.push([n, n.right]);
        if (n.type === "CallExpression" && isMember(n.callee, "push") && n.callee.object.name === id.name) for (const a of n.arguments) parts.push([n, a]);
      }
      for (const [whole, value] of parts) {
        add(whole, text(whole));
        covered.push(whole);
        names(value).forEach(follow);
      }
    }
    if (declared.length) return;
    // A parameter: what each call in this file gives it.
    const fn = nodes.find((n) => isFunction(n) && inside(id, n) && n.params.some((p) => p.name === id.name));
    const called = fn && (fn.id?.name ?? (parent.get(fn).type === "VariableDeclarator" ? parent.get(fn).id.name : null));
    if (!called || followed.has(fn)) return;
    followed.add(fn);
    for (const n of nodes) if (n.type === "CallExpression" && n.callee.name === called) add(n, text(n));
  }

  for (const n of nodes) {
    if (n.type !== "CallExpression" || !(isMember(n.callee, "prepare") || isMember(n.callee, "exec"))) continue;
    // A regular expression's exec() isn't the database's.
    if (nameOf(n.callee) === "exec" && !isMember(n.callee.object, "DB")) continue;
    add(n, `${nameOf(n.callee)}(${n.arguments.map(text).join(", ")})`);
    covered.push(...n.arguments);
    n.arguments.flatMap(names).forEach(follow);
  }
  for (const n of nodes) {
    if (n.type === "CallExpression" && isMember(n.callee, "batch")) add(n, `${text(n.callee)}(…)`);
    const receiver = parent.get(n)?.type === "MemberExpression" && parent.get(n).object === n && ["prepare", "exec", "batch"].includes(nameOf(parent.get(n)));
    if (isMember(n, "DB") && !receiver) add(n, text(parent.get(n)));
    if (n.type === "ObjectPattern" && n.properties.some((p) => p.key?.name === "DB")) add(n, text(parent.get(n)));
    const literal = n.type === "TemplateLiteral" || (n.type === "Literal" && typeof n.value === "string");
    if (literal && SQL.test(text(n)) && !covered.some((c) => inside(n, c))) add(n, text(n));
    const from = ["ImportDeclaration", "ExportNamedDeclaration", "ExportAllDeclaration", "ImportExpression"].includes(n.type) ? n.source : null;
    if (from && typeof from.value === "string" && DATABASE_MODULE.test(from.value)) add(n, text(n));
  }
  return [...uses].sort(([a], [b]) => a.start - b.start).map(([, as]) => as);
}
