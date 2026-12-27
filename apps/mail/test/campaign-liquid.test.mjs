/*
 * The Liquid subset of campaign emails (PRD 37, phase 2): every tag, filter and comparison, missing data, escaping,
 * hostile data, the platform's limits, and the mistakes reported while writing. Pure: no Worker needed.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { MAX_OUTPUT, TooBig, check, render } from "../src/lib/campaigns/liquid.ts";
import { fill } from "../src/lib/campaigns/render.ts";

const ana = {
  email: "ana@example.com",
  first_name: "Ana",
  last_name: "",
  plan: "pro",
  city: "Paris",
  visits: "12",
  score: 4.567,
  since: "2025-03-09",
  tags: ["vip", "early"],
  orders: [
    { id: "A-1042", total: 42.5, items: ["Candle", "Card"] },
    { id: "A-1043", total: 19, items: [] },
    { id: "A-1044", total: 7.25, items: ["Soap"] },
  ],
  address: { street: "12 rue des Copeaux", zip: "69001" },
};
const r = (src, scope = ana, mode = "text", opts = {}) => render(src, scope, mode, { now: Date.UTC(2026, 11, 25, 9, 30), ...opts });

describe("output", () => {
  test("values, paths, items and size/first/last; missing data prints nothing", () => {
    assert.equal(r("{{ first_name }} from {{ city }}"), "Ana from Paris");
    assert.equal(r("{{ address.zip }} {{ orders[0].id }} {{ orders.last.id }} {{ orders.size }} {{ tags.first }}"), "69001 A-1042 A-1044 3 vip");
    assert.equal(r("[{{ nothing }}][{{ address.nope }}][{{ orders[9].id }}][{{ last_name }}]"), "[][][][]");
    assert.equal(r("{{ address }}"), "", "a group prints nothing, never [object Object]");
  });

  test("never a property every object has", () => {
    for (const k of ["constructor", "__proto__", "toString", "hasOwnProperty", "address.constructor", "orders.constructor", "orders.map"]) assert.equal(r(`{{ ${k} }}`), "", k);
  });

  test("the variables of before keep working, in every mode", () => {
    const p = { email: "a@example.com", first_name: "" };
    assert.equal(fill('Hi {{first_name | "there"}}', p, false), "Hi there");
    assert.equal(fill("Hi {{first_name | “there”}}", p, true), "Hi there");
    assert.equal(fill("<p><strong>{{first_name</strong>}}</p>", { email: "", first_name: "Ana" }, true), "<p><strong>Ana</strong></p>");
  });

  test("whitespace control and raw", () => {
    assert.equal(r("a  {{- first_name -}}  b"), "aAnab");
    assert.equal(r("{% raw %}{{ first_name }}{% endraw %}"), " first_name ", "raw text, its braces dropped like any stray ones");
  });
});

describe("tags", () => {
  test("if, elsif, else", () => {
    const t = "{% if plan == 'pro' %}P{% elsif plan == 'team' %}T{% else %}F{% endif %}";
    assert.equal(r(t), "P");
    assert.equal(r(t, { plan: "team" }), "T");
    assert.equal(r(t, {}), "F");
  });

  test("for: items, forloop, limit, offset, reversed, else, break, continue, ranges, groups", () => {
    assert.equal(r("{% for o in orders %}{% if forloop.index > 1 %}, {% endif %}{{ forloop.index }}:{{ o.id }}{% endfor %}"), "1:A-1042, 2:A-1043, 3:A-1044");
    assert.equal(r("{% for o in orders limit: 2 %}{{ o.id }} {% endfor %}"), "A-1042 A-1043 ");
    assert.equal(r("{% for o in orders offset: 1 limit: 1 %}{{ o.id }}{% endfor %}"), "A-1043");
    assert.equal(r("{% for o in orders reversed %}{{ o.id | last }}{% endfor %}"), "432");
    assert.equal(r("{% for o in nothing %}x{% else %}No orders yet{% endfor %}"), "No orders yet");
    assert.equal(r("{% for o in orders %}{% if o.total < 10 %}{% break %}{% endif %}{{ o.id }} {% endfor %}"), "A-1042 A-1043 ");
    assert.equal(r("{% for o in orders %}{% if o.items.size == 0 %}{% continue %}{% endif %}{{ o.id }} {% endfor %}"), "A-1042 A-1044 ");
    assert.equal(r("{% for n in (1..3) %}{{ n }}{% endfor %}"), "123");
    assert.equal(r("{% for o in orders %}{% for i in o.items %}{{ i }}{% if forloop.first %}+{% endif %}{% endfor %}|{% endfor %}"), "Candle+Card||Soap+|");
    assert.equal(r("{% for o in orders %}{{ forloop.length }}{{ forloop.first }}{% endfor %}", ana).slice(0, 5), "3true");
  });

  test("assign and capture; comment drops everything", () => {
    assert.equal(r("{% assign n = orders | size %}{{ n | plus: 1 }}"), "4");
    assert.equal(r("{% capture hi %}Hello {{ first_name }}{% endcapture %}{{ hi | upcase }}"), "HELLO ANA");
    assert.equal(r("a{% comment %} {{ first_name }} {% if %} {% endcomment %}b"), "ab");
  });
});

describe("comparisons", () => {
  test("numbers by value, text in order, contains on text, lists and groups, and/or right to left", () => {
    assert.equal(r("{% if visits > 10 %}y{% endif %}"), "y", "a number written as text compares as a number");
    assert.equal(r("{% if visits >= 12 and visits <= 12 %}y{% endif %}"), "y");
    assert.equal(r("{% if visits != 3 %}y{% endif %}{% if visits <> 3 %}y{% endif %}"), "yy");
    assert.equal(r("{% if since < '2026-01-01' %}y{% endif %}"), "y", "ISO dates in order");
    assert.equal(r("{% if city contains 'ar' %}y{% endif %}{% if tags contains 'vip' %}y{% endif %}{% if address contains 'zip' %}y{% endif %}"), "yyy");
    assert.equal(r("{% if plan == 'free' or plan == 'pro' %}y{% endif %}"), "y");
    assert.equal(r("{% if plan == 'free' and city == 'Paris' or true %}y{% else %}n{% endif %}"), "n", "a and (b or c), as Liquid reads it");
  });

  test("missing data: a condition on it is false, it's never more or less than anything", () => {
    assert.equal(r("{% if nothing %}y{% else %}n{% endif %}"), "n");
    assert.equal(r("{% if nothing > 1 %}y{% endif %}{% if nothing < 1 %}y{% endif %}{% if nothing contains 'a' %}y{% endif %}"), "");
    assert.equal(r("{% if last_name %}y{% else %}n{% endif %}"), "n", "empty text is false");
    assert.equal(r("{% if nothing == empty %}a{% endif %}{% if last_name == empty %}b{% endif %}{% if tags != empty %}c{% endif %}{% if nothing == blank %}d{% endif %}"), "bcd");
    assert.equal(r("{% if nothing == nil %}y{% endif %}"), "y");
  });
});

describe("filters", () => {
  test("text", () => {
    assert.equal(r("{{ city | upcase }} {{ city | downcase }} {{ 'hELLO wORLD' | capitalize }}"), "PARIS paris Hello world");
    assert.equal(r("{{ 'The quick brown fox' | truncate: 10 }}|{{ 'short' | truncate: 10 }}|{{ 'abcdef' | truncate: 4, '…' }}"), "The qui...|short|abc…");
    assert.equal(r("{{ last_name | default: 'friend' }} {{ plan | default: 'x' }}"), "friend pro");
    assert.equal(r("{{ tags | join: ', ' }} {{ tags | join }} {{ tags | size }} {{ city | size }} {{ tags | first }} {{ tags | last }}"), "vip, early vip early 2 5 vip early");
    assert.equal(r("{{ 'a b&c' | url_encode }}"), "a%20b%26c");
  });

  test("numbers and money", () => {
    assert.equal(r("{{ score | round }} {{ score | round: 2 }} {{ visits | plus: 3 }} {{ visits | minus: 2.5 }}"), "5 4.57 15 9.5");
    assert.equal(r("{{ orders[0].total | money }}"), "42.50");
    assert.equal(r("{{ orders[0].total | money: 'EUR' }}", ana, "text", { language: "fr" }), "42,50\u00a0€");
    assert.equal(r("{{ orders[0].total | money: 'usd' }}"), "$42.50");
    assert.equal(r("{{ 'n/a' | money }}"), "n/a", "not a number: as it is");
  });

  test("dates, in the version's language", () => {
    assert.equal(r("{{ since | date: '%e %B %Y' }}"), "9 March 2025");
    assert.equal(r("{{ since | date: '%A %d/%m/%y' }}", ana, "text", { language: "fr" }), "dimanche 09/03/25");
    assert.equal(r("{{ 'now' | date: '%Y-%m-%d %H:%M' }}"), "2026-12-25 09:30");
    assert.equal(r("{{ since | date }}"), "2025-03-09");
    assert.equal(r("{{ 'soon' | date: '%Y' }}"), "soon");
  });
});

describe("where it goes", () => {
  const hostile = { first_name: "<script>alert(1)</script>", note: "{{ first_name }} {% if true %}x{% endif %}", url: "a&b c" };

  test("HTML: values escaped, never markup; the template's own markup kept, loops repeating it", () => {
    assert.equal(r("<p>{{ first_name }}</p>", hostile, "html"), "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
    assert.equal(r("<ul>{% for t in tags %}<li>{{ t }}</li>{% endfor %}</ul>", ana, "html"), "<ul><li>vip</li><li>early</li></ul>");
    assert.equal(r("<p>{% if <b>plan</b> == &quot;pro&quot; %}Pro{% endif %}</p>", ana, "html"), "<p>Pro</p>", "the editor's markup inside a tag is read through");
  });

  test("data is never run as Liquid: a value holding {{ or {% is printed, escaped, without its braces", () => {
    const out = r("{{ note }}", hostile, "text");
    assert.equal(out, " first_name   if true x endif ");
    assert.doesNotMatch(r("{{ note }}", hostile, "html"), /\{|x<|Ana/);
  });

  test("links: values encoded; text: as they are", () => {
    assert.equal(r("https://x.test/?q={{ url }}", hostile, "url"), "https://x.test/?q=a%26b%20c");
    assert.equal(r("{{ url }}", hostile, "text"), "a&b c");
  });
});

describe("mistakes", () => {
  test("check reports the first mistake of each kind, with what it's about", () => {
    assert.deepEqual(check("{% if plan %}x", "text"), [{ code: "unclosed", detail: "if" }]);
    assert.deepEqual(check("{% for o in orders %}x", "text"), [{ code: "unclosed", detail: "for" }]);
    assert.deepEqual(check("x{% endif %}", "text"), [{ code: "unexpected", detail: "endif" }]);
    assert.deepEqual(check("{% if a %}{% else %}{% else %}{% endif %}", "text"), [{ code: "unexpected", detail: "else" }]);
    assert.deepEqual(check("{% include 'x' %}", "text"), [{ code: "unknown_tag", detail: "include" }]);
    // Not allowed (2026-12-27): If, Else if and Else say the same.
    assert.deepEqual(check("{% unless city %}where?{% endunless %}", "text"), [{ code: "unknown_tag", detail: "unless" }]);
    assert.deepEqual(check("{{ name | shout }}", "text"), [{ code: "unknown_filter", detail: "shout" }]);
    assert.deepEqual(check("{% if == %}{% endif %}", "text"), [{ code: "bad_expression", detail: "==" }]);
    assert.deepEqual(check("<p>{% if plan %}</p><p>{% endif %}</p>", "html"), []);
    assert.deepEqual(check('Hi {{first_name | "there"}} {{ not a variable }}', "text"), [], "text that was never an expression isn't a mistake");
  });

  test("conditions and loops on data nobody has are reported; their own names aren't", () => {
    const known = ["email", "first_name", "plan", "orders"];
    assert.deepEqual(check("{% if plna == 'pro' %}{% endif %}", "text", known), [{ code: "unknown_field", detail: "plna" }]);
    assert.deepEqual(check("{% for o in orders %}{% if o.total > 3 and forloop.first %}{% endif %}{% endfor %}{% assign x = 1 %}{% if x %}{% endif %}", "text", known), []);
    assert.deepEqual(check("{{ nickname }}", "text", known), [], "printing something missing is quiet");
  });

  test("an email with a mistake still never shows template syntax", () => {
    assert.equal(fill("Hi {{ first_name }}{% if plan %} pro", { email: "", first_name: "Ana" }, false), "Hi Ana pro");
    assert.equal(fill("<p>{% if %}{{ first_name | shout }}</p>", { email: "", first_name: "Ana" }, true), "<p> first_name | shout </p>");
  });
});

describe("limits", () => {
  test("a person whose data would make more than an email can hold is stopped with TooBig, not the batch", () => {
    const many = { rows: Array.from({ length: 2000 }, (_, i) => i) };
    assert.throws(() => r("{% for a in rows %}{% for b in rows %}{% for c in rows %}x{% endfor %}{% endfor %}{% endfor %}", many), TooBig);
    const big = { s: "x".repeat(MAX_OUTPUT / 4) };
    assert.throws(() => r("{{ s }}{{ s }}{{ s }}{{ s }}{{ s }}", big), TooBig);
    assert.equal(r("{% for a in rows %}.{% endfor %}", many).length, 2000, "a long list on its own is fine");
  });
});

describe("a campaign's mistakes", async () => {
  const { templateProblems } = await import("../src/lib/campaigns/problems.ts");
  const { parseDocument } = await import("../src/lib/campaigns/document/index.ts");
  const doc = parseDocument({
    root: { props: {} },
    content: [
      { type: "Text", props: { id: "hello", text: "<p>{% if plan %}Pro</p>" } },
      { type: "Row", props: { id: "r", layout: "1", one: [{ type: "Button", props: { id: "cta", label: "{{ first_name | shout }}", href: "https://x.test/?e={{ email }}" } }] } },
      { type: "Menu", props: { id: "menu", items: [{ label: "{% if city == 'Paris' %}Paris{% endif %}", href: "https://x.test" }] } },
    ],
  }).value;

  test("every block's words, the subject and preview, in every language; each mistake once, on the default language", () => {
    const found = templateProblems({
      document: doc,
      defaultLanguage: "en",
      fields: ["plan"],
      versions: [
        { language: "fr", subject: "{% if %}", preview: "", words: JSON.stringify({ hello: { text: "<p>Salut</p>" } }) },
        { language: "en", subject: "Hi", preview: "{{ x | nope }}", words: null },
      ],
    });
    assert.deepEqual(
      found.map((p) => [p.language, p.block, p.field, p.problem.code, p.problem.detail]),
      [
        ["en", null, "preview", "unknown_filter", "nope"],
        ["en", "hello", "text", "unclosed", "if"],
        ["en", "cta", "label", "unknown_filter", "shout"],
        ["en", "menu", "items.0.label", "unknown_field", "city"],
        ["fr", null, "subject", "bad_expression", "if"],
      ],
    );
  });

  test("a campaign written before the builder: its message and button", () => {
    const found = templateProblems({ document: null, defaultLanguage: "en", versions: [{ language: "en", subject: "", preview: "", html: "<p>{% for x in y %}</p>", button_label: "Go", button_url: "https://x.test/{{ a | b }}" }] });
    assert.deepEqual(found.map((p) => [p.field, p.problem.code]), [["message", "unclosed"], ["button_url", "unknown_filter"]]);
  });
});
