/*
 * Logic as blocks (PRD 37, amended): If, Switch and Repeat blocks holding blocks, and "Show if" on any block. How a
 * design with them is read, which branch each person gets, the email that comes of it, what the builder does to them,
 * and the mistakes reported. Pure: run directly, without the Worker. Sending is in campaign-sending.test.mjs.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { MAX_DEPTH, blocksOf, inLanguage, parseDocument } from "../src/lib/campaigns/document/index.ts";
import { branchFor, conditionHolds, repeatItems, resolve, ruleHolds, toLiquid } from "../src/lib/campaigns/document/logic.ts";
import { renderDocumentEmail } from "../src/lib/campaigns/document/render.ts";
import { applyTheme, themeById } from "../src/lib/campaigns/document/themes.ts";
import { logicProblems, templateProblems } from "../src/lib/campaigns/problems.ts";
import { addBranch, addElse, duplicate, insert, moveBranch, relocate, removeBranch, updateBranch } from "../src/app/components/campaigns/builder/model.ts";

const ROOT = { props: { background: "#ffffff", content: "#ffffff", text: "#111111", link: "#0055aa", font: "sans", width: 600 } };
const imageUrl = (id) => `https://mail.example.com/i/${id}`;
const text = (id, words = id) => ({ type: "Text", props: { id, text: `<p>${words}</p>` } });
const rule = (field, op, value = "") => ({ field, op, value });
const all = (...rules) => ({ match: "all", rules, liquid: "" });
const any = (...rules) => ({ match: "any", rules, liquid: "" });
const doc = (content) => {
  const d = parseDocument({ root: ROOT, content });
  assert.ok(d.ok, d.error);
  return d.value;
};
const plan = { type: "If", props: { id: "plan", branches: [
  { id: "pro", when: all(rule("plan", "is", "pro")), content: [text("pro-text", "Thanks for being Pro")] },
  { id: "team", when: all(rule("plan", "is", "team")), content: [text("team-text", "Your team")] },
  { id: "rest", else: true, content: [text("free-text", "Try Pro")] },
] } };
const person = (fields, extra = {}) => ({ email: "p@example.com", first_name: "Pat", fields, ...extra });
const htmlFor = (d, who) => renderDocumentEmail({ subject: "", preview: "", document: d, imageUrl }, who).html;
const textFor = (d, who) => renderDocumentEmail({ subject: "", preview: "", document: d, imageUrl }, who).text;

describe("logic blocks: reading a design", () => {
  test("an If keeps its branches in order, the Else last, ids given where missing", () => {
    const d = doc([{ type: "If", props: { id: "i", branches: [{ else: true, content: [] }, { when: all(rule("plan", "is", "pro")), content: [text("a")] }, { id: "b2", when: { match: "nope", rules: [{ field: " city ", op: "bogus", value: 3 }] }, content: [] }] } }]);
    const [i] = d.content;
    assert.deepEqual(i.props.branches.map((b) => [b.id, !!b.else]), [["i-1", false], ["b2", false], ["i-3", true]]);
    assert.deepEqual(i.props.branches[1].when, { match: "all", rules: [{ field: "city", op: "is", value: "" }], liquid: "" });
    assert.equal(i.props.branches[2].when, undefined, "the Else has no condition");
  });

  test("an If without branches gets one; a Switch's values are text, empty ones dropped; a Repeat always has its two", () => {
    const d = doc([
      { type: "If", props: { id: "i" } },
      { type: "Switch", props: { id: "s", field: "plan", branches: [{ id: "c1", values: ["pro", 2, "", "  team "], content: [] }, { id: "d", else: true, content: [] }] } },
      { type: "Repeat", props: { id: "r", list: "orders", as: "email", limit: 5000, branches: [{ id: "x", content: [text("t")] }, { id: "y", content: [] }] } },
    ]);
    assert.equal(d.content[0].props.branches.length, 1);
    assert.deepEqual(d.content[1].props.branches[0].values, ["pro", "2", "team"]);
    const r = d.content[2].props;
    assert.equal(r.as, "item", "a person's own field can't be the item's name");
    assert.equal(r.limit, 1000);
    assert.deepEqual(r.branches.map((b) => [b.id, !!b.else, b.content.length]), [["x", false, 1], ["r-2", true, 0]], "a second branch without else is dropped, the empty one added");
  });

  test("between rows a branch holds rows; in a column it holds blocks, never rows", () => {
    const row = { type: "Row", props: { id: "row", layout: "1", one: [text("x")] } };
    assert.ok(parseDocument({ content: [{ type: "If", props: { id: "i", branches: [{ id: "b", when: all(rule("plan", "is", "pro")), content: [row] }] } }] }).ok);
    const inColumn = { type: "Row", props: { id: "outer", layout: "1", one: [{ type: "If", props: { id: "i", branches: [{ id: "b", when: all(rule("plan", "is", "pro")), content: [row] }] } }] } };
    const r = parseDocument({ content: [inColumn] });
    assert.equal(r.ok, false);
    assert.match(r.error, /row can't go inside a column/);
  });

  test("logic inside logic goes MAX_DEPTH deep, not deeper; ids stay unique across branches", () => {
    const nest = (n) => (n === 0 ? text("leaf") : { type: "If", props: { id: `i${n}`, branches: [{ id: `b${n}`, when: all(rule("plan", "is", "pro")), content: [nest(n - 1)] }] } });
    assert.ok(parseDocument({ content: [nest(MAX_DEPTH)] }).ok);
    assert.match(parseDocument({ content: [nest(MAX_DEPTH + 1)] }).error, /at most/);
    const twice = parseDocument({ content: [{ type: "If", props: { id: "i", branches: [{ id: "a", when: all(), content: [text("a")] }] } }] });
    assert.match(twice.error, /used twice/, "a branch's id can't be a block's");
  });

  test("Show if is kept on a block or a row only when it says something", () => {
    const d = doc([
      { type: "Text", props: { id: "a", text: "<p>a</p>", when: all(rule("plan", "is", "pro")) } },
      { type: "Text", props: { id: "b", text: "<p>b</p>", when: { match: "all", rules: [] } } },
      { type: "Row", props: { id: "r", layout: "1", when: { liquid: "city == 'Paris'" }, one: [] } },
    ]);
    assert.deepEqual(d.content[0].props.when, all(rule("plan", "is", "pro")));
    assert.equal("when" in d.content[1].props, false);
    assert.equal(d.content[2].props.when.liquid, "city == 'Paris'");
  });

  test("blocksOf and the words of a language reach inside every branch", () => {
    const d = doc([plan]);
    assert.deepEqual(blocksOf(d).map((b) => b.props.id), ["pro-text", "team-text", "free-text"]);
    const fr = inLanguage(d, { "free-text": { text: "<p>Essayez Pro</p>" } });
    assert.equal(blocksOf(fr)[2].props.text, "<p>Essayez Pro</p>");
  });
});

describe("logic blocks: who gets what", () => {
  const scope = { plan: "pro", total: "120.5", city: "", tags: ["vip", "new"], visits: 3, since: "2024-05-01" };
  test("rules compare as Liquid does: numbers as numbers, empty is empty, lists hold items", () => {
    assert.ok(ruleHolds(rule("plan", "is", " pro "), scope));
    assert.ok(ruleHolds(rule("plan", "is_not", "team"), scope));
    assert.ok(ruleHolds(rule("total", "gt", "100"), scope), "a number written as text");
    assert.ok(!ruleHolds(rule("total", "lt", "99"), scope));
    assert.ok(ruleHolds(rule("visits", "gte", "3"), scope) && ruleHolds(rule("visits", "lte", "3"), scope));
    assert.ok(ruleHolds(rule("since", "lt", "2025-01-01"), scope), "ISO dates compare by their text");
    assert.ok(ruleHolds(rule("city", "empty"), scope) && ruleHolds(rule("missing", "empty"), scope));
    assert.ok(ruleHolds(rule("plan", "not_empty"), scope));
    assert.ok(ruleHolds(rule("tags", "contains", "vip"), scope) && !ruleHolds(rule("tags", "contains", "vi"), scope));
    assert.ok(ruleHolds(rule("plan", "contains", "ro"), scope));
    assert.ok(!ruleHolds(rule("missing", "gt", "0"), scope), "nothing isn't more than anything");
    assert.ok(!ruleHolds(rule("plan", "is", ""), scope), "a rule without its value never holds");
    assert.ok(!ruleHolds(rule("", "not_empty"), scope));
  });

  test("all, any, none, and a condition written in Liquid", () => {
    const pat = person(scope);
    assert.ok(conditionHolds(all(rule("plan", "is", "pro"), rule("visits", "gt", "2")), pat));
    assert.ok(!conditionHolds(all(rule("plan", "is", "pro"), rule("visits", "gt", "5")), pat));
    assert.ok(conditionHolds(any(rule("plan", "is", "team"), rule("visits", "gt", "2")), pat));
    assert.ok(!conditionHolds(all(), pat), "an unfinished condition: nobody");
    assert.ok(conditionHolds({ match: "all", rules: [], liquid: "plan == 'pro' and tags contains 'vip'" }, pat));
    assert.ok(!conditionHolds({ match: "all", rules: [], liquid: "plan == " }, pat), "Liquid with a mistake: nobody");
    assert.ok(conditionHolds({ match: "all", rules: [], liquid: "first_name == 'Pat'" }, pat), "the person's own details too");
  });

  test("an If gives the first branch that holds, else its Else, else nothing; a Switch its case, else Default", () => {
    const [i] = doc([plan]).content;
    assert.equal(branchFor(i, person({ plan: "team" })).id, "team");
    assert.equal(branchFor(i, person({ plan: "free" })).id, "rest");
    const noElse = { ...i, props: { ...i.props, branches: i.props.branches.slice(0, 2) } };
    assert.equal(branchFor(noElse, person({})), null);
    const [s] = doc([{ type: "Switch", props: { id: "s", field: "seats", branches: [{ id: "few", values: ["1", "2"], content: [] }, { id: "five", values: ["5"], content: [] }, { id: "d", else: true, content: [] }] } }]).content;
    assert.equal(branchFor(s, person({ seats: 2 })).id, "few", "2 matches '2'");
    assert.equal(branchFor(s, person({ seats: "5.0" })).id, "five");
    assert.equal(branchFor(s, person({})).id, "d");
  });

  test("a Repeat goes through a list up to its limit; anything but a list is nothing", () => {
    const [r] = doc([{ type: "Repeat", props: { id: "r", list: "orders", limit: 2, branches: [] } }]).content;
    assert.deepEqual(repeatItems(r, person({ orders: [1, 2, 3] })), [1, 2]);
    assert.deepEqual(repeatItems(r, person({ orders: "1,2" })), []);
    assert.deepEqual(repeatItems(r, person({})), []);
  });

  test("a condition as Liquid: what 'Write it in Liquid' starts from", () => {
    assert.equal(toLiquid(all(rule("plan", "is", "pro"), rule("total", "gt", "10"), rule("city", "empty"))), 'plan == "pro" and total > 10 and city == blank');
    assert.equal(toLiquid(any(rule("name", "is", 'say "hi"'), rule("", "is", "x"), rule("tags", "not_empty"))), `name == 'say "hi"' or tags != blank`);
    assert.equal(toLiquid({ match: "all", rules: [], liquid: "a == 1" }), "a == 1");
  });
});

describe("logic blocks: the email each person gets", () => {
  test("each person gets their branch, and only it, in the HTML and the plain text", () => {
    const d = doc([text("top", "Hello"), plan]);
    for (const [p, has, not] of [
      ["pro", "Thanks for being Pro", ["Your team", "Try Pro"]],
      ["team", "Your team", ["Thanks for being Pro", "Try Pro"]],
      ["free", "Try Pro", ["Thanks for being Pro", "Your team"]],
    ]) {
      const html = htmlFor(d, person({ plan: p }));
      assert.ok(html.includes("Hello") && html.includes(has), p);
      for (const n of not) assert.ok(!html.includes(n), `${p} doesn't get ${n}`);
      assert.ok(textFor(d, person({ plan: p })).includes(has));
    }
    assert.ok(!htmlFor(d, person({ plan: "pro" })).includes("data-branch"), "no builder marks in mail");
  });

  test("Show if leaves a block or a row out for whoever it doesn't hold for", () => {
    const d = doc([
      { type: "Text", props: { id: "a", text: "<p>Paris only</p>", when: all(rule("city", "is", "Paris")) } },
      { type: "Row", props: { id: "r", layout: "1", when: all(rule("vip", "not_empty")), one: [text("v", "VIP row")] } },
      text("all", "Everyone"),
    ]);
    const paris = htmlFor(d, person({ city: "Paris" }));
    assert.ok(paris.includes("Paris only") && !paris.includes("VIP row") && paris.includes("Everyone"));
    const vip = htmlFor(d, person({ city: "Lyon", vip: "yes" }));
    assert.ok(!vip.includes("Paris only") && vip.includes("VIP row"));
  });

  test("a Repeat draws its blocks once per item with the item and forloop, and its other branch for an empty list", () => {
    const d = doc([
      {
        type: "Repeat",
        props: {
          id: "orders",
          list: "orders",
          as: "order",
          branches: [
            { id: "each", content: [text("line", '{{ forloop.index }}. {{ order.name }} — {{ order.total | money: "EUR" }}{% if forloop.last %} (last){% endif %}')] },
            { id: "none", else: true, content: [text("none-text", "No orders yet")] },
          ],
        },
      },
    ]);
    const amy = person({ orders: [{ name: "Lamp", total: 40 }, { name: "Desk <b>", total: 210.5 }] }, { language: "fr" });
    const html = htmlFor(d, amy);
    assert.ok(html.includes("1. Lamp"), html);
    assert.ok(html.includes("2. Desk &lt;b&gt;") && html.includes("(last)"), "values escaped, forloop known");
    assert.ok(/210,50\s?€/.test(html), "money in the person's language");
    assert.ok(!html.includes("No orders yet"));
    const t = textFor(d, amy);
    assert.ok(t.includes("1. Lamp") && t.includes("2. Desk <b>"), "the plain text per item too");
    assert.ok(htmlFor(d, person({ orders: [] })).includes("No orders yet"));
  });

  test("logic in a column, and an If inside a branch: Pro customers in Paris", () => {
    const d = doc([
      {
        type: "Row",
        props: {
          id: "row",
          layout: "1-1",
          one: [text("left", "Left")],
          two: [{ type: "If", props: { id: "pro", branches: [{ id: "p", when: all(rule("plan", "is", "pro")), content: [{ type: "If", props: { id: "paris", branches: [{ id: "pp", when: all(rule("city", "is", "Paris")), content: [text("pp-t", "Pro in Paris")] }, { id: "po", else: true, content: [text("po-t", "Pro elsewhere")] }] } }] }] } }],
        },
      },
    ]);
    assert.ok(htmlFor(d, person({ plan: "pro", city: "Paris" })).includes("Pro in Paris"));
    assert.ok(htmlFor(d, person({ plan: "pro", city: "Lyon" })).includes("Pro elsewhere"));
    const free = htmlFor(d, person({ plan: "free", city: "Paris" }));
    assert.ok(free.includes("Left") && !free.includes("Pro in") && !free.includes("Pro elsewhere"));
  });

  test("a list too long to draw is too big for this person, as for text", () => {
    const d = doc([{ type: "Repeat", props: { id: "r", list: "rows", branches: [{ id: "e", content: [text("t", "x"), text("u", "y")] }] } }]);
    assert.throws(() => resolve(d, person({ rows: Array.from({ length: 30_000 }, (_, i) => i) })), /too_big/);
  });

  test("the builder draws every logic block as a frame: a tab per branch, the open one's blocks, where rows can go", () => {
    const d = doc([plan, { type: "Row", props: { id: "row", layout: "1", one: [{ type: "Switch", props: { id: "s", field: "plan", branches: [{ id: "c", values: ["pro"], content: [] }] } }] } }]);
    const marks = {
      placeholders: { column: "Drop a block here", email: "Empty", branch: "Drop blocks here" },
      logic: { tabs: { pro: "If plan is pro", team: "Else if plan is team", rest: "Else", c: "Case pro" }, open: { plan: "team" }, add: { If: "Else if", Switch: "Case" }, addElse: { If: "Else", Switch: "Default" } },
    };
    const html = renderDocumentEmail({ subject: "", preview: "", document: d, imageUrl, marks }, person({ plan: "pro" })).html;
    assert.ok(html.includes('data-tab="pro"') && html.includes("If plan is pro") && html.includes('data-tab="rest"'));
    assert.ok(html.includes('data-branch="team" data-rows="1"'), "the open branch, between rows: takes rows");
    assert.ok(html.includes("Your team") && !html.includes("Thanks for being Pro"), "only the open branch is drawn");
    assert.ok(html.includes('data-branch="c" style'), "in a column: no rows");
    assert.ok(html.includes('data-add-else="s"') && !html.includes('data-add-else="plan"'), "+ Default only where there's none");
    assert.ok(html.includes("Drop blocks here"), "an empty branch is a drop zone");
  });

  test("a Repeat in the builder: the first item to change, then the person's other items as they get them, not pickable", () => {
    const d = doc([{ type: "Repeat", props: { id: "r", list: "orders", as: "o", branches: [{ id: "each", content: [text("line", "<p>{{ forloop.index }}. {{ o }}</p>")] }, { id: "none", else: true, content: [] }] } }]);
    const marks = { placeholders: { branch: "Drop" }, logic: { tabs: {}, open: {}, add: { If: "", Switch: "" }, addElse: { If: "", Switch: "" } } };
    const html = renderDocumentEmail({ subject: "", preview: "", document: d, imageUrl, marks }, person({ orders: ["Chair", "Lamp", "Desk"] })).html;
    for (const s of ["1. Chair", "2. Lamp", "3. Desk"]) assert.ok(html.includes(s), s);
    assert.equal(html.match(/data-block="line"/g).length, 1, "only the first item is the block itself");
    assert.ok(html.indexOf('data-repeat-more="r"') < html.indexOf("2. Lamp"));
    const one = renderDocumentEmail({ subject: "", preview: "", document: d, imageUrl, marks }, person({ orders: ["Chair"] })).html;
    assert.ok(!one.includes("data-repeat-more"), "one item: nothing more");
  });

  test("Show if in the builder: the block stays, dimmed, for a person it doesn't hold for", () => {
    const d = doc([{ type: "Text", props: { id: "a", text: "<p>Paris only</p>", when: all(rule("city", "is", "Paris")) } }]);
    const marks = { placeholders: {} };
    const html = renderDocumentEmail({ subject: "", preview: "", document: d, imageUrl, marks }, person({ city: "Lyon" })).html;
    assert.ok(html.includes("Paris only") && html.includes('[data-block="a"]{opacity:.4}'));
  });

  test("themes dress blocks inside branches too", () => {
    const d = doc([{ type: "If", props: { id: "i", branches: [{ id: "b", when: all(rule("plan", "is", "pro")), content: [{ type: "Button", props: { id: "btn", label: "Go", href: "https://example.com" } }] }] } }]);
    const night = applyTheme(d, themeById("night"));
    assert.notEqual(blocksOf(night)[0].props.background, blocksOf(d)[0].props.background);
  });
});

describe("logic blocks: in the builder", () => {
  const design = () => doc([text("a"), plan, { type: "Row", props: { id: "row", layout: "1", one: [{ type: "If", props: { id: "inner", branches: [{ id: "ib", when: all(rule("plan", "is", "pro")), content: [] }] } }] } }]).content;
  const ids = (list) => list.map((it) => it.props?.id ?? it.id);
  const row = { type: "Row", props: { id: "new-row", layout: "1", stack: true, background: "", image: "", padding: 0, split: [100], gap: 16, valign: "top", bleed: false, reverse: false, hide: "none", radius: 0, above: 0, below: 0, one: [], two: [], three: [], four: [] } };

  test("a block dropped into a branch goes there; a row only into a branch between rows", () => {
    const into = insert(design(), { branch: "rest", at: 0 }, text("n"));
    assert.deepEqual(ids(into[1].props.branches[2].content), ["n", "free-text"]);
    assert.deepEqual(ids(insert(design(), { branch: "rest" }, row)[1].props.branches[2].content), ["free-text", "new-row"]);
    const d = design();
    assert.equal(insert(d, { branch: "ib" }, row), d, "a branch in a column takes no row");
  });

  test("moving in and out of branches, and never into itself", () => {
    const d = design();
    const moved = relocate(d, "a", { branch: "pro", at: 1 });
    assert.deepEqual(ids(moved), ["plan", "row"]);
    assert.deepEqual(ids(moved[0].props.branches[0].content), ["pro-text", "a"]);
    const out = relocate(d, "team-text", { at: 0 });
    assert.deepEqual(ids(out), ["team-text", "a", "plan", "row"]);
    assert.equal(relocate(d, "plan", { branch: "team", at: 0 }), d, "an If into its own branch");
    assert.equal(relocate(d, "row", { branch: "ib", at: 0 }), d, "a row into a branch inside itself");
    assert.equal(relocate(d, "pro-text", { branch: "pro", at: 0 }), d, "where it already is");
  });

  test("branches: Else if before the Else, one Else, never fewer than one branch, the Else stays last", () => {
    let n = 0;
    const id = () => `new-${++n}`;
    const added = addBranch(design(), "plan", id);
    assert.deepEqual(ids(added.content[1].props.branches), ["pro", "team", "new-1", "rest"]);
    assert.equal(addElse(design(), "plan", id).content[1].props.branches.length, 3, "it has its Else already");
    const one = removeBranch(removeBranch(design(), "plan", "pro"), "plan", "team");
    assert.deepEqual(ids(one[1].props.branches), ["team", "rest"], "the last Else if stays");
    assert.deepEqual(ids(moveBranch(design(), "plan", "team", -1)[1].props.branches), ["team", "pro", "rest"]);
    const d = design();
    assert.equal(moveBranch(d, "plan", "team", 1), d, "nothing goes after the Else");
    const changed = updateBranch(design(), "plan", "pro", { when: all(rule("plan", "is", "gold")) });
    assert.equal(changed[1].props.branches[0].when.rules[0].value, "gold");
  });

  test("a duplicated logic block gets new ids for its branches and what they hold", () => {
    let n = 0;
    const { content, id } = duplicate(design(), "plan", () => `c${++n}`);
    const copy = content.find((it) => it.props.id === id);
    const all = [copy.props.id, ...copy.props.branches.flatMap((b) => [b.id, ...ids(b.content)])];
    assert.equal(new Set(all).size, all.length);
    assert.ok(all.every((x) => x.startsWith("c")));
  });
});

describe("logic blocks: mistakes", () => {
  const fields = ["plan", "city", "orders"];
  const codes = (list) => list.map((x) => [x.block, x.field, x.problem.code, x.problem.detail]);

  test("unfinished rules, fields nobody has, Liquid that can't be read", () => {
    const d = doc([
      { type: "If", props: { id: "i", branches: [
        { id: "a", when: all(rule("plan", "is", "")), content: [] },
        { id: "b", when: all(rule("shoe_size", "gt", "40")), content: [] },
        { id: "c", when: { match: "all", rules: [], liquid: "plan == " }, content: [] },
        { id: "d", when: { match: "all", rules: [], liquid: "plan == 'x' %}{% if 1" }, content: [] },
        { id: "e", when: all(rule("plan", "not_empty")), content: [] },
      ] } },
      { type: "Text", props: { id: "t", text: "<p>x</p>", when: all(rule("", "is", "x")) } },
    ]);
    assert.deepEqual(codes(logicProblems(d, fields)), [
      ["i", "branches.0", "incomplete_condition", "plan"],
      ["i", "branches.1", "unknown_field", "shoe_size"],
      ["i", "branches.2", "bad_expression", "plan =="],
      ["i", "branches.3", "bad_expression", "plan == 'x' %}{% if 1"],
      ["t", "when", "incomplete_condition", ""],
    ]);
  });

  test("a Switch without a field, a case without values, a value in two cases; a Repeat without a list", () => {
    const d = doc([
      { type: "Switch", props: { id: "s", field: "", branches: [{ id: "a", values: [], content: [] }, { id: "b", values: ["pro", "team"], content: [] }, { id: "c", values: ["team"], content: [] }] } },
      { type: "Repeat", props: { id: "r", list: "", branches: [] } },
      { type: "Repeat", props: { id: "r2", list: "wishlist", branches: [] } },
    ]);
    assert.deepEqual(codes(logicProblems(d, fields)), [
      ["s", "field", "incomplete_condition", ""],
      ["s", "branches.0", "incomplete_condition", ""],
      ["s", "branches.2", "duplicate_case", "team"],
      ["r", "list", "incomplete_condition", ""],
      ["r2", "list", "unknown_field", "wishlist"],
    ]);
  });

  test("inside a Repeat its item and forloop are known, outside they aren't", () => {
    const d = doc([
      { type: "Repeat", props: { id: "r", list: "orders", as: "order", branches: [{ id: "e", content: [{ type: "Text", props: { id: "in", text: "<p>{% if order.total > 10 and forloop.first %}big{% endif %}</p>", when: all(rule("order.total", "gt", "1")) } }] }] } },
      { type: "Text", props: { id: "out", text: "<p>{% if order.total > 10 %}big{% endif %}</p>" } },
    ]);
    const all_ = templateProblems({ document: d, versions: [{ language: "en", subject: "", preview: "" }], defaultLanguage: "en", fields });
    assert.deepEqual(codes(all_), [["out", "text", "unknown_field", "order"]]);
  });

  test("the logic's mistakes are told once, in the default language, with every language's word mistakes", () => {
    const d = doc([{ type: "If", props: { id: "i", branches: [{ id: "a", when: all(), content: [text("t", "ok")] }] } }]);
    const words = JSON.stringify({ t: { text: "<p>{% if %}</p>" } });
    const all_ = templateProblems({ document: d, versions: [{ language: "fr", subject: "", preview: "", words }, { language: "en", subject: "", preview: "" }], defaultLanguage: "en", fields });
    assert.deepEqual(all_.map((x) => [x.language, x.block, x.problem.code]), [["en", "i", "incomplete_condition"], ["fr", "t", "bad_expression"]]);
  });
});
