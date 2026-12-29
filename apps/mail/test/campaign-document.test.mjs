/*
 * A campaign's design (PRD 36, phase 1): the document the builder saves, its checks, the email it becomes, and
 * campaigns written before the builder turned into one. Pure: run directly, without the Worker. Sending a designed
 * campaign is in campaign-sending.test.mjs.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { blocksOf, inLanguage, parseDocument, parseWords, wordsToSave } from "../src/lib/campaigns/document/index.ts";
import { columnWidths, renderDocumentEmail } from "../src/lib/campaigns/document/render.ts";
import { styleText } from "../src/lib/campaigns/document/text.ts";
import { eventIcs, eventWhen, zonedToUtc } from "../src/lib/campaigns/document/event.ts";
import { fromLegacy } from "../src/lib/campaigns/document/legacy.ts";
import { designHasContent } from "../src/lib/campaigns/document/content.ts";
import { renderCampaign } from "../src/lib/campaigns/render.ts";

const IMG = "f0000000-0000-4000-8000-000000000001";
const IMG2 = "f0000000-0000-4000-8000-000000000002";
const anna = { email: "anna@example.com", first_name: "Anna" };
const nobody = { email: "x@example.com" };
const footer = { reason: "You subscribed to Product updates.", sender: "Alpha news", address: "1 Main St\nParis", unsubscribeLabel: "Unsubscribe", unsubscribeUrl: "https://mail.example.com/u/abc" };
const imageUrl = (id) => `https://mail.example.com/campaign-image/c1/${id}`;

/** A newsletter: a header image, a two-column row (image + text), three products, a button. */
const newsletter = {
  root: { props: { background: "#F4F4F2", content: "#ffffff", text: "#222222", link: "#0055aa", font: "serif", width: 600 } },
  content: [
    { type: "Image", props: { id: "hero", src: IMG, alt: "Our {{first_name}} spring", href: "", width: 100 } },
    {
      type: "Row",
      props: {
        id: "intro",
        layout: "1-2",
        one: [{ type: "Image", props: { id: "pic", src: "https://cdn.example.com/a.png", alt: "", width: 100, href: "https://example.com/a?e={{email}}" } }],
        two: [{ type: "Text", props: { id: "hello", text: '<h1>Hi {{first_name | "there"}}</h1><p>New <strong>things</strong> and <a href="https://example.com/news">news</a>.</p>' } }],
      },
    },
    {
      type: "Row",
      props: {
        id: "products",
        layout: "1-1-1",
        stack: true,
        one: [{ type: "Text", props: { id: "p1", text: "<p>One</p>" } }],
        two: [{ type: "Text", props: { id: "p2", text: "<p>Two</p>" } }],
        three: [{ type: "Text", props: { id: "p3", text: "<p>Three</p>" } }],
      },
    },
    { type: "Divider", props: { id: "d" } },
    { type: "Button", props: { id: "cta", label: "Shop now", href: "https://example.com/shop?e={{email}}", background: "#AA0000", full: true } },
    { type: "Spacer", props: { id: "s", height: 40 } },
  ],
};
const doc = () => {
  const p = parseDocument(newsletter);
  assert.equal(p.ok, true, p.error);
  return p.value;
};

describe("the document", () => {
  test("a document is normalised: colours lowercased, numbers clamped, unknown properties dropped, defaults filled", () => {
    const d = doc();
    assert.deepEqual(d.root.props, { background: "#f4f4f2", content: "#ffffff", text: "#222222", link: "#0055aa", font: "serif", width: 600, viewOnline: false });
    const button = blocksOf(d).find((b) => b.props.id === "cta");
    assert.deepEqual(button.props, {
      id: "cta",
      label: "Shop now",
      href: "https://example.com/shop?e={{email}}",
      background: "#aa0000",
      color: "#ffffff",
      radius: 6,
      full: true,
      align: "left",
      // Written before widths: `full` becomes the width, the rest their defaults.
      width: "full",
      fixed: 200,
      size: "md",
      style: "filled",
      borderWidth: 2,
      above: 0,
      below: 0,
    });
    const odd = parseDocument({
      root: { props: { background: "red", width: 5000, font: "Comic Sans" } },
      content: [{ type: "Spacer", props: { id: "s", height: 9999, onclick: "x" } }, { type: "Image", props: { id: "i", width: -3 } }],
    });
    assert.equal(odd.ok, true);
    assert.deepEqual(odd.value.root.props, { background: "#ffffff", content: "#ffffff", text: "#1a1a1a", link: "#1a56db", font: "sans", width: 720, viewOnline: false });
    assert.deepEqual(odd.value.content[0].props, { id: "s", height: 160 });
    assert.equal(odd.value.content[1].props.width, 10);
    // JSON as the database holds it.
    assert.equal(parseDocument(JSON.stringify(newsletter)).ok, true);
  });

  test("the builder's settings keep to their limits, and a document written before them reads as it did", () => {
    const d = parseDocument({
      root: { props: {} },
      content: [
        { type: "Row", props: { id: "r", layout: "1-1", split: [30, 70], gap: 99, valign: "sideways", hide: "phone", bleed: true, reverse: "yes", above: -4, below: 500 } },
        { type: "Row", props: { id: "bad-split", layout: "1-1-1", split: [50, 50] } },
        { type: "Row", props: { id: "bad-sum", layout: "1-1", split: [40, 40] } },
        { type: "Row", props: { id: "too-thin", layout: "1-1", split: [5, 95] } },
        { type: "Image", props: { id: "i", src: "https://example.com/a.png", fit: "cover", shape: "7:5", focus: { x: 140, y: "x" } } },
        { type: "Button", props: { id: "b", label: "Go", href: "https://example.com", width: "fixed", fixed: 9000, size: "xl", style: "outline", borderWidth: 0 } },
        { type: "Text", props: { id: "t", text: "<p>Hi</p>", size: 3, color: "red" } },
      ],
    });
    assert.equal(d.ok, true);
    const [row, badSplit, badSum, thin, img, btn, text] = d.value.content;
    assert.deepEqual([row.props.split, row.props.gap, row.props.valign, row.props.hide, row.props.bleed, row.props.reverse, row.props.above, row.props.below], [[30, 70], 48, "top", "phone", true, false, 0, 96]);
    assert.deepEqual(badSplit.props.split, [33, 33, 34], "a split that isn't one share per column is the layout's");
    assert.deepEqual(badSum.props.split, [50, 50], "shares that don't add up to 100 are the layout's");
    assert.deepEqual(thin.props.split, [50, 50], "no column thinner than 10%");
    assert.deepEqual([img.props.fit, img.props.shape, img.props.focus, img.props.original], ["cover", "original", { x: 100, y: 50 }, "https://example.com/a.png"]);
    assert.deepEqual([btn.props.width, btn.props.fixed, btn.props.size, btn.props.style, btn.props.borderWidth, btn.props.full], ["fixed", 600, "md", "outline", 1, false]);
    assert.deepEqual([text.props.size, text.props.color], [10, ""]);
    // The phase 1 newsletter, saved before these settings, gets every default.
    const old = parseDocument(JSON.stringify(newsletter)).value;
    for (const it of old.content) assert.deepEqual([it.props.above ?? 0, it.props.below ?? 0], [0, 0]);
  });

  test("a document it doesn't know is refused, with why", () => {
    const bad = (content, why) => {
      const r = parseDocument({ root: { props: {} }, content });
      assert.equal(r.ok, false, JSON.stringify(content));
      assert.match(r.error, why);
    };
    bad([{ type: "Script", props: { id: "x" } }], /unknown block "Script"/);
    bad([{ type: "Text", props: { text: "<p>no id</p>" } }], /needs an id/);
    bad([{ type: "Text", props: { id: "a" } }, { type: "Spacer", props: { id: "a" } }], /used twice/);
    bad([{ type: "Row", props: { id: "r", layout: "1-1", one: [{ type: "Row", props: { id: "inner" } }] } }], /row can't go inside a column/);
    bad([{ type: "Row", props: { id: "r", layout: "1", two: [{ type: "Text", props: { id: "t" } }] } }], /has no column two/);
    bad([{ type: "Row", props: { id: "r", one: "nope" } }], /must be a list/);
    bad(Array.from({ length: 301 }, (_, i) => ({ type: "Spacer", props: { id: `s${i}` } })), /at most 300 blocks/);
    // Rows count too, even empty ones at the end: they draw tables in every email.
    bad(Array.from({ length: 301 }, (_, i) => ({ type: "Row", props: { id: `r${i}` } })), /at most 300 blocks/);
    bad(Array.from({ length: 30_000 }, (_, i) => ({ type: "Row", props: { id: `r${i}` } })), /at most 300 blocks/);
    bad(Array.from({ length: 301 }, (_, i) => ({ type: "If", props: { id: `if${i}`, branches: [] } })), /at most 300 blocks/);
    assert.equal(parseDocument("{oops").ok, false);
    assert.equal(parseDocument({ content: "x" }).ok, false);
    assert.equal(parseDocument(null).ok, false);
  });

  test("each language has its own words, by block; a block without them keeps the default's", () => {
    const words = parseWords(JSON.stringify({ hello: { text: "<p>Salut</p>", label: "ignored on text" }, cta: { label: "Acheter" }, hero: { alt: "Printemps" }, gone: { text: "x" }, bad: "x" }));
    assert.equal(words.ok, true);
    const fr = inLanguage(doc(), words.value);
    const by = Object.fromEntries(blocksOf(fr).map((b) => [b.props.id, b.props]));
    assert.equal(by.hello.text, "<p>Salut</p>");
    assert.equal(by.cta.label, "Acheter");
    assert.equal(by.cta.href, "https://example.com/shop?e={{email}}", "the default's link, when the language has none");
    assert.equal(by.hero.alt, "Printemps");
    assert.equal(by.p1.text, "<p>One</p>");
    assert.equal(parseWords(null).ok, true);
    assert.equal(parseWords("[").ok, false);
  });
});

describe("the email", () => {
  test("tables and inline styles, columns that stack on phones, variables filled, the footer always there", () => {
    const r = renderDocumentEmail({ subject: 'News for {{first_name | "you"}}\n', preview: "Spring is here", document: doc(), imageUrl }, anna, footer);
    assert.equal(r.subject, "News for Anna");
    assert.match(r.html, /^<!DOCTYPE html>/);
    assert.match(r.html, /<!--\[if mso\]><table role="presentation" width="600"/, "a fixed width for Outlook on Windows");
    assert.match(r.html, /@media only screen and \(max-width:600px\)\{\.gm-col\{display:block!important;width:100%!important/);
    assert.equal((r.html.match(/class="gm-col"/g) ?? []).length, 5, "the two-column and three-column rows stack");
    assert.match(r.html, /<h1 style="margin:0 0 8px;font-size:28px[^"]*">Hi Anna<\/h1>/, "every tag has its own style");
    assert.match(r.html, /<a href="https:\/\/example.com\/news" style="color:#0055aa;text-decoration:underline">news<\/a>/);
    assert.match(r.html, /font-family:Georgia/);
    assert.match(r.html, new RegExp(`<img src="https://mail.example.com/campaign-image/c1/${IMG}" alt="Our Anna spring" width="552"`));
    assert.match(r.html, /href="https:\/\/example.com\/a\?e=anna%40example.com"/, "variables in links are encoded");
    assert.match(r.html, /bgcolor="#aa0000"[^>]*><a href="https:\/\/example.com\/shop\?e=anna%40example.com" style="display:block/);
    assert.match(r.html, /Spring is here/);
    assert.match(r.html, /1 Main St<br>Paris/);
    assert.match(r.html, /href="https:\/\/mail.example.com\/u\/abc"/);
    assert.ok(!/\{\{|\}\}/.test(r.subject + r.html + r.text));
    // The plain text: blocks in reading order, links written out, the footer.
    assert.equal(
      r.text,
      [
        "https://example.com/a?e=anna%40example.com",
        "Hi Anna\nNew things and news (https://example.com/news).",
        "One",
        "Two",
        "Three",
        "Shop now: https://example.com/shop?e=anna%40example.com",
        "--\nYou subscribed to Product updates.\nAlpha news\n1 Main St\nParis\nUnsubscribe: https://mail.example.com/u/abc",
      ].join("\n\n"),
    );
    // Without a footer (a preview of the design alone), none.
    assert.ok(!renderDocumentEmail({ subject: "", preview: "", document: doc(), imageUrl }, anna).html.includes("Unsubscribe"));
  });

  test("the builder's marks are only on its canvas: mail that goes out has none", () => {
    const placeholders = { Text: "Text", Image: "No picture yet", Button: "No label yet", Divider: "Divider", Spacer: "Space", column: "Drop a block here", email: "Your email is empty" };
    const d = parseDocument({
      root: { props: {} },
      content: [
        { type: "Image", props: { id: "pic", src: "" } },
        { type: "Row", props: { id: "row", layout: "1-1", one: [{ type: "Button", props: { id: 'b"x', label: "", href: "" } }], two: [] } },
        { type: "Text", props: { id: "t", text: "<p>Hi</p>" } },
      ],
    }).value;
    const sent = renderDocumentEmail({ subject: "", preview: "", document: d, imageUrl }, anna, footer).html;
    assert.ok(!sent.includes("data-block") && !sent.includes("data-column") && !sent.includes("data-slot"));
    assert.ok(!sent.includes("No picture yet") && !sent.includes("Drop a block here"), "nothing to send is drawn as nothing");
    const canvas = renderDocumentEmail({ subject: "", preview: "", document: d, imageUrl, marks: { placeholders } }, anna, footer).html;
    for (const id of ["pic", "row", "b&quot;x", "t"]) assert.ok(canvas.includes(`data-block="${id}"`), id);
    assert.ok(canvas.includes("No picture yet") && canvas.includes("No label yet"), "an empty image and button can still be selected");
    assert.ok(canvas.includes('data-column="two"') && canvas.includes("Drop a block here"), "an empty column shows where to drop");
    assert.ok(!canvas.includes('data-column="one"'), "a column with blocks has no placeholder");
    assert.ok(canvas.includes('data-slot="one"') && canvas.includes('data-slot="two"'), "every column is marked, filled or not");
    assert.ok(!canvas.includes("Your email is empty"));
    const empty = { root: { props: d.root.props }, content: [] };
    assert.ok(renderDocumentEmail({ subject: "", preview: "", document: empty, imageUrl, marks: { placeholders } }, anna).html.includes('data-column="email"'), "an empty email shows where to start");
    assert.ok(!renderDocumentEmail({ subject: "", preview: "", document: empty, imageUrl }, anna).html.includes("data-column"));
  });

  test("the builder's settings reach the email: sizes, colours, space, button widths and outline, image frame", () => {
    const d = parseDocument({
      root: { props: {} },
      content: [
        { type: "Text", props: { id: "h", text: "<h2>Big</h2>", size: 40, color: "#aa0000", above: 10, below: 20 } },
        { type: "Text", props: { id: "t", text: "<p>Small</p>", size: 13 } },
        { type: "Button", props: { id: "b1", label: "Outline", href: "https://example.com", style: "outline", borderWidth: 3, background: "#123456", size: "lg" } },
        { type: "Button", props: { id: "b2", label: "Fixed", href: "https://example.com", width: "fixed", fixed: 240, size: "sm" } },
        { type: "Image", props: { id: "i", src: "https://example.com/a.png", background: "#eeeeee", padding: 12 } },
        { type: "Divider", props: { id: "d", above: 4 } },
      ],
    }).value;
    const html = renderDocumentEmail({ subject: "", preview: "", document: d, imageUrl }, anna).html;
    assert.match(html, /<h2 style="[^"]*font-size:40px/, "a heading alone takes its size");
    assert.match(html, /padding:18px 0 28px;[^"]*color:#aa0000/, "space around adds to the block's own, and its colour");
    assert.match(html, /font-size:13px;line-height:1\.6;color:#1a1a1a;text-align:left"><p/, "a text's size is its cell's");
    assert.match(html, /border:3px solid #123456;border-radius:6px"><a [^>]*padding:16px 32px;[^"]*font-size:18px/, "outline, large");
    assert.ok(!/bgcolor="#123456"/.test(html), "an outline button has no fill");
    assert.match(html, /width="240" style="border-collapse:separate;width:240px"/, "a fixed width");
    assert.match(html, /padding:8px 16px;[^"]*font-size:14px/, "small");
    assert.match(html, /bgcolor="#eeeeee" style="padding:12px;background:#eeeeee"/, "an image whole, on its background");
    assert.match(html, /padding:16px 0 12px/, "a divider's space above");
  });

  test("rows: their split, gap, alignment, corners, reversed on phones, hidden on a size, full bleed", () => {
    const row = (props) => ({ type: "Row", props: { id: "r", layout: "1-1", one: [{ type: "Text", props: { id: "a", text: "<p>A</p>" } }], two: [{ type: "Text", props: { id: "b", text: "<p>B</p>" } }], ...props } });
    const render = (props, marks) =>
      renderDocumentEmail({ subject: "", preview: "", document: parseDocument({ root: { props: {} }, content: [row(props)] }).value, imageUrl, ...(marks ? { marks: { placeholders: {} } } : {}) }, anna).html;
    const widths = (h) => [...h.matchAll(/class="gm-col"[^>]* width="(\d+)"/g)].map((m) => Number(m[1]));
    // 552 inside, less one 24 px gap: 30% and 70% of 528, each with half the gap on its inner side.
    assert.deepEqual(widths(render({ split: [30, 70], gap: 24 })), [158 + 12, 369 + 12]);
    assert.match(render({ valign: "middle" }), /valign="middle" style="vertical-align:middle/);
    assert.match(render({ radius: 12 }), /border-radius:12px;overflow:hidden/);
    const reversed = render({ reverse: true });
    assert.match(reversed, /dir="rtl"/);
    assert.ok(reversed.indexOf(">B<") < reversed.indexOf(">A<"), "written last first, so a phone stacks B above A");
    const phone = render({ hide: "phone" });
    assert.match(phone, /class="gm-hide-phone"/);
    assert.match(phone, /\.gm-hide-phone\{display:none!important/);
    const computer = render({ hide: "computer" });
    assert.match(computer, /class="gm-hide-computer"[^>]*display:none;mso-hide:all/, "hidden until the phone media query shows it");
    assert.ok(!/class="gm-hide-computer"[^>]*display:none/.test(render({ hide: "computer" }, true)), "in the builder it's dimmed, not gone");
    const bleed = render({ bleed: true, background: "#ffeecc" });
    assert.match(bleed, /<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffeecc" style="border-collapse:collapse;background:#ffeecc"><tr><td align="center" style="padding:0 12px">/, "the background runs the window's width");
    assert.match(bleed, /max-width:600px;border-collapse:collapse/, "the content stays at the email's width");
    assert.match(render({ above: 20, below: 8 }), /<td style="padding:20px 0 8px"><table[^>]*><tr><td style="padding:0px">/, "space around a row, outside its background");
  });

  test("columns share the width, less the gaps between them; a row kept side by side doesn't stack", () => {
    assert.deepEqual(columnWidths("1", 552), [552]);
    assert.deepEqual(columnWidths("1-1", 552), [268, 268]);
    assert.deepEqual(columnWidths("1-2", 552), [178, 357]);
    assert.deepEqual(columnWidths("1-1-1-1", 552), [126, 126, 126, 126]);
    const icons = parseDocument({
      root: { props: {} },
      content: [{ type: "Row", props: { id: "r", layout: "1-1", stack: false, one: [{ type: "Image", props: { id: "a", src: IMG, width: 50 } }], two: [] } }],
    }).value;
    const html = renderDocumentEmail({ subject: "", preview: "", document: icons, imageUrl }, nobody).html;
    assert.ok(!html.includes('class="gm-col"'));
    assert.match(html, /width="134"/, "an image at half its 268 px column");
  });

  test("what someone typed or changed by hand can't become markup, nor a link we wouldn't send", () => {
    const evil = { email: "e@example.com", first_name: '<img src=x onerror=alert(1)>"' };
    const d = parseDocument({
      root: { props: {} },
      content: [
        { type: "Text", props: { id: "t", text: '<p onclick="x">Hi {{first_name}}</p><script>alert(1)</script><a href="javascript:alert(1)">x</a><img src=x><p style="position:fixed">y' } },
        { type: "Image", props: { id: "i", src: "javascript:alert(1)" } },
        { type: "Image", props: { id: "j", src: "../../etc/passwd" } },
        { type: "Button", props: { id: "b", label: "<b>Go</b>", href: "javascript:alert(1)" } },
        { type: "Button", props: { id: "c", label: '"><script>', href: "https://example.com/?x={{first_name}}" } },
      ],
    }).value;
    const { html } = renderDocumentEmail({ subject: "", preview: "", document: d, imageUrl }, evil);
    const tags = (html.match(/<[^>]*>/g) ?? []).join("");
    assert.ok(!/<script|<img src=x|onerror=|onclick|javascript:|position:fixed|etc\/passwd/i.test(tags), tags);
    assert.match(html, /Hi &lt;img src=x onerror=alert\(1\)&gt;&quot;/);
    assert.match(html, /&lt;script&gt;/, "a tag that isn't the composer's shows as text");
    assert.match(html, /<a style="[^"]*">x<\/a>/, "a link we wouldn't send keeps its text, without the address");
    assert.ok(!html.includes(">&lt;b&gt;Go"), "a button without a link we'd send isn't drawn");
    assert.match(html, /&quot;&gt;&lt;script&gt;<\/a>/);
    assert.match(html, /x=%3Cimg%20src%3Dx/);
  });

  test("a text block's tags are always closed inside it", () => {
    const s = { color: "#000", link: "#00f", font: "x" };
    assert.equal(styleText('<p><a href="https://a.com">open', s), '<p style="margin:0"><a href="https://a.com" style="color:#00f;text-decoration:underline">open</a></p>');
    assert.equal(styleText("</p></strong>text<br/>", s), "text<br>");
    assert.equal(styleText('<ol start="3"><li value="3">a</li><li style="list-style:none"><ul><li>b', s).replace(/ style="[^"]*"/g, (m) => (m.includes("none") ? m : "")), '<ol start="3"><li value="3">a</li><li style="margin:0;list-style:none"><ul><li>b</li></ul></li></ol>');
    assert.equal(styleText("a < b > c <!-- hidden -->", s), "a &lt; b &gt; c ");
  });

  test("opens: the first uploaded image counts them, or an invisible image when there's none", () => {
    const two = parseDocument({
      root: { props: {} },
      content: [
        { type: "Image", props: { id: "web", src: "https://cdn.example.com/x.png" } },
        { type: "Image", props: { id: "a", src: IMG } },
        { type: "Image", props: { id: "b", src: IMG2 } },
      ],
    }).value;
    const own = "https://mail.example.com/o/token-anna";
    const html = renderDocumentEmail({ subject: "", preview: "", document: two, imageUrl, openImage: own }, anna).html;
    assert.ok(html.includes(`src="${own}"`));
    assert.ok(!html.includes(`campaign-image/c1/${IMG}"`), "the first upload loads from the person's own address");
    assert.ok(html.includes(`campaign-image/c1/${IMG2}"`), "the others as usual");
    assert.ok(!html.includes('width="1" height="1"'));
    const plain = parseDocument({ root: { props: {} }, content: [{ type: "Text", props: { id: "t", text: "<p>Hi</p>" } }] }).value;
    const pixel = renderDocumentEmail({ subject: "", preview: "", document: plain, imageUrl, pixel: own }, anna).html;
    assert.match(pixel, new RegExp(`<img src="${own}" alt="" width="1" height="1"`));
  });
});

describe("campaigns written before the builder", () => {
  const campaign = { header_image: IMG, default_language: "en" };
  const versions = [
    { language: "en", html: '<p style="margin:0">Hello {{first_name}}</p>', button_label: "Read", button_url: "https://example.com/en" },
    { language: "fr", html: "<p>Bonjour {{first_name}}</p>", button_label: "Lire", button_url: "https://example.com/fr" },
  ];

  test("become a header image, one text block and the button, with each language's words", () => {
    const { document, words } = fromLegacy(campaign, versions);
    assert.equal(parseDocument(document).ok, true, "a valid document");
    assert.deepEqual(document.content.map((b) => b.type), ["Image", "Text", "Button"]);
    assert.deepEqual(Object.keys(words), ["fr"]);
    const fr = renderDocumentEmail({ subject: "", preview: "", document: inLanguage(document, words.fr), imageUrl }, anna, footer);
    assert.match(fr.html, /Bonjour Anna/);
    assert.match(fr.html, /href="https:\/\/example.com\/fr"[^>]*>Lire<\/a>/);
    // Without a header image or a button, neither block.
    assert.deepEqual(fromLegacy({ header_image: "", default_language: "en" }, [{ ...versions[0], button_label: "" }]).document.content.map((b) => b.type), ["Text"]);
  });

  test("and say the same things as the email they were sent as", () => {
    const old = renderCampaign(
      { subject: "s", preview: "", html: versions[0].html, text: "Hello {{first_name}}", buttonLabel: "Read", buttonUrl: "https://example.com/en", headerImage: imageUrl(IMG) },
      anna,
      footer,
    );
    const { document } = fromLegacy(campaign, versions);
    const now = renderDocumentEmail({ subject: "s", preview: "", document, imageUrl }, anna, footer);
    assert.equal(now.text, old.text, "the same plain text");
    const visible = (html) => html.replace(/<style>[^<]*<\/style>/, "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    assert.equal(visible(now.html), visible(old.html), "the same words, in the same order");
    for (const r of [old, now]) assert.ok(r.html.includes(`src="${imageUrl(IMG)}"`) && r.html.includes('href="https://example.com/en"'));
  });
});

describe("phase 3 blocks", () => {
  const VID = "f0000000-0000-4000-8000-000000000003";
  const doc = (content) => {
    const r = parseDocument({ root: { props: {} }, content });
    assert.equal(r.ok, true, r.error);
    return r.value;
  };
  const mail = (d, person = anna, extra = {}) => renderDocumentEmail({ subject: "S", preview: "", document: d, imageUrl, assetUrl: (p) => `https://mail.example.com${p}`, ...extra }, person, footer);

  test("each keeps to its limits, with defaults, and a block it doesn't know is still refused", () => {
    const d = doc([
      { type: "Video", props: { id: "v", url: " https://youtu.be/abc ", src: VID, width: 500 } },
      { type: "Social", props: { id: "s", links: [{ network: "nope", href: "https://a.example" }, ...Array(20).fill({ network: "x", href: "https://x.com/a" })], size: 99 } },
      { type: "Menu", props: { id: "m", items: [{ label: "Shop", href: "https://example.com" }, "junk"], separator: "wave" } },
      { type: "Table", props: { id: "t", cells: [["a", "b", "c", "d", "e", "f", "g"], ["x"]] } },
      { type: "Code", props: { id: "c", code: "X".repeat(500) } },
      { type: "Row", props: { id: "r", layout: "1", image: VID, one: [{ type: "Quote", props: { id: "q", text: "Hi", accent: "red" } }, { type: "Card", props: { id: "k", heading: "H" } }] } },
    ]);
    const [v, s, m, t, c, r] = d.content;
    assert.deepEqual([v.props.url, v.props.width, v.props.original], ["https://youtu.be/abc", 100, VID]);
    assert.equal(s.props.links.length, 12);
    assert.equal(s.props.links[0].network, "website", "an unknown network becomes a website link");
    assert.equal(s.props.size, 48);
    assert.deepEqual(m.props.items, [{ label: "Shop", href: "https://example.com" }]);
    assert.equal(m.props.separator, "dot");
    assert.deepEqual(t.props.cells, [["a", "b", "c", "d", "e", "f"], ["x", "", "", "", "", ""]], "six columns at most, every row as wide as the widest");
    assert.equal(c.props.code.length, 100);
    assert.equal(r.props.image, VID);
    assert.equal(r.props.one[0].props.accent, "#e5e5e5");
    assert.equal(r.props.one[1].props.buttonBackground, "#1a1a1a");
    assert.equal(parseDocument({ content: [{ type: "Carousel", props: { id: "z" } }] }).ok, false);
  });

  test("they reach the email: video linked, icons from the app, menu, card, quote, table, code, a row's picture", () => {
    const d = doc([
      { type: "Video", props: { id: "v", url: "https://youtu.be/abc", src: VID, alt: "Our film" } },
      { type: "Social", props: { id: "s", style: "dark", links: [{ network: "instagram", href: "https://instagram.com/alpha" }, { network: "email", href: "hello@alpha.example" }, { network: "x", href: "javascript:alert(1)" }] } },
      { type: "Menu", props: { id: "m", items: [{ label: "Shop", href: "https://example.com/shop" }, { label: "Blog <b>", href: "" }] } },
      { type: "Card", props: { id: "k", src: IMG, heading: "Chair for {{first_name}}", text: "Oak\nHandmade", label: "Buy", href: "https://example.com/chair" } },
      { type: "Quote", props: { id: "q", text: "Lovely", name: "Sam", role: "Buyer" } },
      { type: "Table", props: { id: "t", cells: [["Item", "Price"], ["Chair", "€90"]], stripes: true } },
      { type: "Code", props: { id: "c", code: "WELCOME10", caption: "Your code" } },
      { type: "Row", props: { id: "r", layout: "1", background: "#000000", image: IMG2, one: [] } },
    ]);
    const { html, text } = mail(d);
    assert.match(html, /<a href="https:\/\/youtu.be\/abc"[^>]*><img src="https:\/\/mail.example.com\/campaign-image\/c1\/f0000000-0000-4000-8000-000000000003" alt="Our film"/);
    assert.match(html, /src="https:\/\/mail.example.com\/email\/social\/instagram-dark.png" alt="Instagram"/);
    assert.match(html, /href="mailto:hello@alpha.example"/);
    assert.doesNotMatch(html, /javascript:/, "a link that isn't a web address is left out");
    assert.match(html, /<a href="https:\/\/example.com\/shop"[^>]*>Shop<\/a>/);
    assert.match(html, /Blog &lt;b&gt;/);
    assert.match(html, /Chair for Anna/);
    assert.match(html, /Oak<br>Handmade/);
    assert.match(html, /href="https:\/\/example.com\/chair"[^>]*>Buy</);
    assert.match(html, /font-style:italic[^>]*>Lovely/);
    assert.match(html, /<th[^>]*>Item<\/th>/);
    assert.match(html, /<td[^>]*>€90<\/td>/);
    assert.match(html, /dashed[\s\S]*Your code[\s\S]*WELCOME10/);
    assert.match(html, /background="https:\/\/mail.example.com\/campaign-image\/c1\/f0000000-0000-4000-8000-000000000002"/);
    assert.match(html, /bgcolor="#000000"/, "the colour stays for Outlook");
    for (const line of ["Our film: https://youtu.be/abc", "Instagram: https://instagram.com/alpha", "Email: hello@alpha.example", "Shop: https://example.com/shop", "Chair for Anna\nOak\nHandmade\nBuy: https://example.com/chair", "“Lovely”\n— Sam, Buyer", "Item | Price\nChair | €90", "Your code: WELCOME10"])
      assert.ok(text.includes(line), `plain text has ${JSON.stringify(line)}`);
  });

  test("only an Image block's first upload counts the open, whatever comes before it", () => {
    const d = doc([
      { type: "Video", props: { id: "v", url: "https://youtu.be/abc", src: VID } },
      { type: "Card", props: { id: "k", src: IMG2, heading: "H" } },
      { type: "Image", props: { id: "i", src: IMG } },
    ]);
    const { html } = mail(d, anna, { openImage: "https://mail.example.com/o/own" });
    assert.match(html, /campaign-image\/c1\/f0000000-0000-4000-8000-000000000003/, "the video keeps its picture");
    assert.match(html, /campaign-image\/c1\/f0000000-0000-4000-8000-000000000002/, "the card keeps its picture");
    assert.match(html, /src="https:\/\/mail.example.com\/o\/own"/);
    assert.doesNotMatch(html, /campaign-image\/c1\/f0000000-0000-4000-8000-000000000001/);
  });

  test("other languages change their words only: menu and table by position, the rest by name", () => {
    const d = doc([
      { type: "Menu", props: { id: "m", items: [{ label: "Shop", href: "https://example.com/shop" }, { label: "Blog", href: "https://example.com/blog" }] } },
      { type: "Table", props: { id: "t", cells: [["Item", "Price"], ["Chair", "€90"]] } },
      { type: "Card", props: { id: "k", heading: "Chair", text: "Oak", label: "Buy", href: "https://example.com/en" } },
      { type: "Quote", props: { id: "q", text: "Lovely", name: "Sam", role: "Buyer" } },
      { type: "Code", props: { id: "c", code: "HELLO", caption: "Your code" } },
    ]);
    const w = parseWords({ m: { items: [{ label: "Boutique" }] }, t: { cells: [["Article", "Prix"]] }, k: { heading: "Chaise", href: "https://example.com/fr" }, q: { role: "Client" }, c: { caption: "Votre code", code: "BONJOUR" } });
    assert.equal(w.ok, true);
    const { html } = mail(inLanguage(d, w.value));
    assert.match(html, />Boutique</);
    assert.match(html, />Blog</, "a link the language doesn't have keeps the default's");
    assert.match(html, /href="https:\/\/example.com\/shop"/);
    assert.match(html, />Article</);
    assert.match(html, />Chair</, "a cell it doesn't have stays");
    assert.match(html, /Chaise/);
    assert.match(html, /href="https:\/\/example.com\/fr"/);
    assert.match(html, /Client/);
    assert.match(html, /Votre code[\s\S]*BONJOUR/);
  });

  test("empty, they send nothing; in the builder they show a placeholder", () => {
    const d = doc(["Video", "Social", "Menu", "Card", "Quote", "Table", "Code"].map((type, i) => ({ type, props: { id: `b${i}` } })));
    assert.doesNotMatch(renderDocumentEmail({ subject: "S", preview: "", document: d, imageUrl }, anna).html, /<a |<img /);
    const marks = { placeholders: { Text: "", Image: "", Button: "", Divider: "", Spacer: "", Video: "VIDEO?", Social: "SOCIAL?", Menu: "MENU?", Card: "CARD?", Quote: "QUOTE?", Table: "TABLE?", Code: "CODE?", column: "", email: "" } };
    const html = mail(d, anna, { marks }).html;
    for (const p of ["VIDEO?", "SOCIAL?", "MENU?", "CARD?", "QUOTE?", "TABLE?", "CODE?"]) assert.ok(html.includes(p), p);
  });
});

describe("a video's picture", async () => {
  const { videoThumbnail } = await import("../src/lib/campaigns/video.ts");
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0]).buffer;
  const fake = (routes) => {
    const asked = [];
    const f = async (url) => {
      asked.push(String(url));
      const r = routes[String(url)];
      if (!r) return new Response("no", { status: 404 });
      return typeof r === "string" ? new Response(r, { headers: { "content-type": "application/json" } }) : new Response(r);
    };
    f.asked = asked;
    return { fetcher: f, asked, sniff: (b) => (new Uint8Array(b)[0] === 0xff ? "image/jpeg" : null), limit: 2 * 1024 * 1024 };
  };

  test("YouTube: its largest picture, else the one every video has; asked only of YouTube's picture host", async () => {
    const f = fake({ "https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg": JPEG });
    const r = await videoThumbnail("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10", f);
    assert.equal(r.ok, true);
    assert.equal(r.type, "image/jpeg");
    assert.deepEqual(f.asked, ["https://img.youtube.com/vi/dQw4w9WgXcQ/maxresdefault.jpg", "https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg"]);
    assert.equal((await videoThumbnail("https://youtu.be/dQw4w9WgXcQ", fake({ "https://img.youtube.com/vi/dQw4w9WgXcQ/maxresdefault.jpg": JPEG }))).ok, true);
  });

  test("Vimeo: the picture its oEmbed names, only from Vimeo's picture host", async () => {
    const ok = await videoThumbnail("https://vimeo.com/76979871", fake({ "https://vimeo.com/api/oembed.json?width=1280&url=https%3A%2F%2Fvimeo.com%2F76979871": JSON.stringify({ thumbnail_url: "https://i.vimeocdn.com/video/1.jpg" }), "https://i.vimeocdn.com/video/1.jpg": JPEG }));
    assert.equal(ok.ok, true);
    const elsewhere = fake({ "https://vimeo.com/api/oembed.json?width=1280&url=https%3A%2F%2Fvimeo.com%2F1": JSON.stringify({ thumbnail_url: "http://169.254.169.254/latest" }) });
    assert.deepEqual(await videoThumbnail("https://vimeo.com/1", elsewhere), { ok: false, reason: "missing" });
    assert.equal(elsewhere.asked.length, 1, "a picture elsewhere is never fetched");
  });

  test("any other link is never fetched; a page that isn't an image is refused", async () => {
    const f = fake({});
    assert.deepEqual(await videoThumbnail("https://example.com/video.mp4", f), { ok: false, reason: "link" });
    assert.deepEqual(await videoThumbnail("https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ", f), { ok: false, reason: "link" });
    assert.equal(f.asked.length, 0);
    const html = fake({ "https://img.youtube.com/vi/dQw4w9WgXcQ/maxresdefault.jpg": new TextEncoder().encode("<html>").buffer });
    assert.equal((await videoThumbnail("https://youtu.be/dQw4w9WgXcQ", html)).ok, false);
  });
});

describe("phase 5: events and the web version", () => {
  const ev = (props = {}) => ({ type: "Event", props: { id: "e1", heading: "Open house", start: "2027-07-01T18:00", end: "", timezone: "Europe/Paris", label: "Add to calendar", ...props } });
  const doc = (content, root = {}) => {
    const r = parseDocument({ root: { props: root }, content });
    assert.ok(r.ok, r.error);
    return r.value;
  };
  const person = { email: "ana@example.com", first_name: "Ana" };
  const footer = { reason: "You subscribed.", sender: "Alpha", address: "", unsubscribeLabel: "Unsubscribe", unsubscribeUrl: "https://m.test/u/x", viewLabel: "View it in your browser" };

  test("an event's times are checked: a wall time or nothing, a zone the runtime knows or UTC", () => {
    const [e] = blocksOf(doc([ev({ start: "2027-07-01T18:00:59Z", end: "tomorrow", timezone: "Mars/Olympus" })]));
    assert.equal(e.props.start, "2027-07-01T18:00");
    assert.equal(e.props.end, "");
    assert.equal(e.props.timezone, "UTC");
  });

  test("a wall time becomes the right instant on either side of a change of hour", () => {
    assert.equal(new Date(zonedToUtc("2027-07-01T18:00", "Europe/Paris")).toISOString(), "2027-07-01T16:00:00.000Z", "summer: UTC+2");
    assert.equal(new Date(zonedToUtc("2027-01-15T18:00", "Europe/Paris")).toISOString(), "2027-01-15T17:00:00.000Z", "winter: UTC+1");
    assert.equal(new Date(zonedToUtc("2027-03-14T09:30", "America/New_York")).toISOString(), "2027-03-14T13:30:00.000Z", "the day the clocks change");
    assert.equal(zonedToUtc("", "UTC"), null);
    assert.match(eventWhen({ start: "2027-07-01T18:00", end: "2027-07-02T10:00", timezone: "Europe/Paris" }), /1 July 2027, 18:00 – Friday, 2 July 2027, 10:00/);
  });

  test("the .ics escapes text, folds long lines and lasts an hour without an end", () => {
    const [e] = blocksOf(doc([ev({ details: "Line one\nWith, commas; and \\ backslash " + "x".repeat(120) })]));
    const ics = eventIcs(e.props, "uid-1", Date.UTC(2026, 11, 25));
    assert.match(ics, /DTSTART:20270701T160000Z\r\nDTEND:20270701T170000Z/);
    assert.ok(ics.includes(String.raw`DESCRIPTION:Line one\nWith\, commas\; and \\ backslash`), "escaped");
    assert.ok(ics.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75), "folded");
    assert.equal(eventIcs({ ...e.props, start: "" }, "u", 0), null);
  });

  test("without a calendar link (the builder, a preview) an event has no button; without a start it isn't drawn", () => {
    const d = doc([ev()]);
    const plain = renderDocumentEmail({ subject: "S", preview: "", document: d, imageUrl: (x) => x }, person).html;
    assert.match(plain, /Open house/);
    assert.doesNotMatch(plain, /Add to calendar/);
    const linked = renderDocumentEmail({ subject: "S", preview: "", document: d, imageUrl: (x) => x, eventUrl: () => "https://m.test/e/x.ics" }, person).html;
    assert.match(linked, /href="https:\/\/m\.test\/e\/x\.ics"[^>]*>Add to calendar/);
    const none = renderDocumentEmail({ subject: "S", preview: "", document: doc([ev({ start: "", heading: "" })]), imageUrl: (x) => x }, person).html;
    assert.doesNotMatch(none, /Add to calendar/);
  });

  test("an event's words change per language; its times don't", () => {
    const d = inLanguage(doc([ev()]), parseWords({ e1: { heading: "Portes ouvertes", location: "Lyon", details: "Vin", start: "2030-01-01T00:00" } }).value);
    const [e] = blocksOf(d);
    assert.equal(e.props.heading, "Portes ouvertes");
    assert.equal(e.props.location, "Lyon");
    assert.equal(e.props.details, "Vin");
    assert.equal(e.props.start, "2027-07-01T18:00");
  });

  test("View in browser shows only when the design asks for it, with a link and its words", () => {
    const content = [{ type: "Text", props: { id: "t", text: "<p>Hi</p>" } }];
    const on = renderDocumentEmail({ subject: "S", preview: "", document: doc(content, { viewOnline: true }), imageUrl: (x) => x, viewUrl: "https://m.test/v/abc" }, person, footer);
    assert.match(on.html, /href="https:\/\/m\.test\/v\/abc"[^>]*>View it in your browser/);
    assert.match(on.text, /^View it in your browser: https:\/\/m\.test\/v\/abc/);
    const off = renderDocumentEmail({ subject: "S", preview: "", document: doc(content), imageUrl: (x) => x, viewUrl: "https://m.test/v/abc" }, person, footer);
    assert.doesNotMatch(off.html, /View it in your browser/);
    const noLink = renderDocumentEmail({ subject: "S", preview: "", document: doc(content, { viewOnline: true }), imageUrl: (x) => x }, person, footer);
    assert.doesNotMatch(noLink.html, /View it in your browser/, "the web version itself has no link to itself");
  });
});

describe("phase 7: themes", async () => {
  const { THEMES, applyTheme, currentTheme, themeById } = await import("../src/lib/campaigns/document/themes.ts");
  const parsed = parseDocument({
    root: { props: { width: 640, viewOnline: true } },
    content: [
      { type: "Text", props: { id: "t", text: "<p>Hello <b>{{first_name}}</b></p>", color: "#ff0000" } },
      { type: "Button", props: { id: "b", label: "Shop", href: "https://example.com/shop", background: "#123456" } },
      {
        type: "Row",
        props: { id: "r", layout: "1-1", background: "#abcdef", one: [{ type: "Image", props: { id: "i", src: "https://example.com/a.png", alt: "A chair" } }], two: [{ type: "Divider", props: { id: "d" } }] },
      },
      { type: "Row", props: { id: "r2", layout: "1", one: [{ type: "Social", props: { id: "s", style: "dark", links: [{ network: "x", href: "https://example.com/x" }] } }] } },
    ],
  });
  assert.ok(parsed.ok);
  const doc = parsed.value;

  test("every theme is a valid design: parsing it again changes nothing", () => {
    for (const theme of THEMES) {
      const themed = applyTheme(doc, theme);
      const again = parseDocument(JSON.parse(JSON.stringify(themed)));
      assert.ok(again.ok, theme.id);
      assert.deepEqual(again.value, themed, theme.id);
    }
  });

  test("a theme changes the look, never the words, links, images, layout, width or extras", () => {
    const night = applyTheme(doc, themeById("night"));
    const words = (d) => JSON.stringify(blocksOf(d).map((b) => [b.type, b.props.id, b.props.text, b.props.label, b.props.href, b.props.src, b.props.alt, b.props.links]));
    assert.equal(words(night), words(doc));
    assert.deepEqual(night.content.map((i) => [i.type, i.props.id, i.props.layout]), doc.content.map((i) => [i.type, i.props.id, i.props.layout]));
    assert.equal(night.root.props.width, 640);
    assert.equal(night.root.props.viewOnline, true);
    assert.equal(night.root.props.background, "#0f1115");
    const [text, button, , divider, social] = blocksOf(night);
    assert.equal(text.props.color, "", "text follows the email's colour");
    assert.equal(button.props.background, "#e8ff59");
    assert.equal(divider.props.color, themeById("night").line);
    assert.equal(social.props.style, "light", "single-colour icons turn light on a dark theme");
    assert.equal(night.content[2].props.background, themeById("night").soft, "a coloured row takes the theme's");
    assert.equal(night.content[3].props.background, "", "a see-through row stays so");
  });

  test("an outline theme draws outline buttons in its colour; the picked theme is recognised", () => {
    const minimal = applyTheme(doc, themeById("minimal"));
    const button = blocksOf(minimal).find((b) => b.type === "Button");
    assert.equal(button.props.style, "outline");
    assert.equal(button.props.color, "#111111");
    assert.equal(currentTheme(minimal), "minimal");
    assert.equal(currentTheme(doc), null);
    const html = renderDocumentEmail({ subject: "S", preview: "", document: minimal, imageUrl: (x) => x }, { email: "a@example.com" }).html;
    assert.match(html, /border:2px solid #111111/);
  });
});

describe("phase 6: before sending", async () => {
  const { GMAIL_CLIP, emailChecks } = await import("../src/lib/campaigns/document/checks.ts");
  test("pictures without alt text are listed (not empty image blocks); Gmail's cut is measured in bytes", () => {
    const d = parseDocument({
      root: { props: {} },
      content: [
        { type: "Image", props: { id: "a", src: "https://example.com/a.png", alt: "" } },
        { type: "Image", props: { id: "b", src: "", alt: "" } },
        { type: "Image", props: { id: "c", src: "https://example.com/c.png", alt: "A chair" } },
        { type: "Row", props: { id: "r", layout: "1", one: [{ type: "Card", props: { id: "d", src: "https://example.com/d.png", alt: " ", heading: "Lamp" } }] } },
      ],
    }).value;
    const small = emailChecks(d, "<p>hi</p>");
    assert.deepEqual(small.missingAlt, ["a", "d"]);
    assert.equal(small.clipped, false);
    assert.equal(emailChecks(d, "é".repeat(GMAIL_CLIP / 2 + 1)).clipped, true, "two bytes each");
    assert.equal(emailChecks(d, "e".repeat(GMAIL_CLIP)).clipped, false);
  });
});

describe("fixes from review: what counts as content", () => {
  const has = (content) => designHasContent(JSON.stringify({ root: { props: {} }, content }));
  test("any block that shows something is content, inside logic too; a divider or a space alone isn't", async () => {
    assert.equal(has([{ type: "Card", props: { id: "c", heading: "The oak chair" } }]), true);
    assert.equal(has([{ type: "Event", props: { id: "e", heading: "Open house", start: "2027-01-15T18:00", end: "2027-01-15T20:00", timezone: "Europe/Paris" } }]), true);
    assert.equal(has([{ type: "Table", props: { id: "t", cells: [["Item", "Price"], ["", ""]] } }]), true);
    assert.equal(has([{ type: "Quote", props: { id: "q", text: "<p>Lovely</p>" } }]), true);
    assert.equal(has([{ type: "Code", props: { id: "k", code: "PRO-WINTER" } }]), true);
    assert.equal(has([{ type: "Menu", props: { id: "m", items: [{ label: "Shop", href: "https://example.com" }] } }]), true);
    assert.equal(has([{ type: "If", props: { id: "if", branches: [{ id: "b", when: { match: "all", rules: [{ field: "plan", op: "is", value: "pro" }] }, content: [{ type: "Card", props: { id: "c2", heading: "Pro" } }] }] } }]), true);
    assert.equal(has([{ type: "Divider", props: { id: "d" } }, { type: "Spacer", props: { id: "s" } }]), false);
    assert.equal(has([{ type: "Table", props: { id: "t2", cells: [["", ""], ["", ""]] } }, { type: "Card", props: { id: "c3" } }]), false);
  });
});

describe("fixes from review: the text part and the builder's saves", () => {
  test("a link the HTML part wouldn't send isn't in the text part either", () => {
    const d = {
      root: { props: {} },
      content: [{ type: "Text", props: { id: "t", text: '<p><a href="javascript:alert(1)">Click</a> and <a href="https://example.com/ok">this</a></p>' } }],
    };
    const r = renderDocumentEmail({ subject: "", preview: "", document: d, imageUrl: (id) => id }, { email: "a@example.com" });
    assert.doesNotMatch(r.text, /javascript:/i);
    assert.doesNotMatch(r.html, /javascript:/i);
    assert.match(r.text, /Click/);
    assert.match(r.text, /this \(https:\/\/example\.com\/ok\)/);
  });

  test("the builder saves every language it's written in: one with no words left is saved empty", () => {
    assert.deepEqual(wordsToSave({ fr: { t1: { text: "<p>Bonjour</p>" } } }, ["en", "fr", "de"], "en"), { de: {}, fr: { t1: { text: "<p>Bonjour</p>" } } });
    assert.deepEqual(wordsToSave({}, ["en", "fr"], "en"), { fr: {} }, "a translation undone to nothing");
    assert.deepEqual(wordsToSave({}, ["en"], "en"), {});
    assert.deepEqual(wordsToSave({}, ["en", "fr", "de"], "en", ["fr"]), { de: {} }, "a translation that couldn't be read is left as it is");
    assert.deepEqual(wordsToSave({ fr: { t1: { text: "<p>Réécrit</p>" } } }, ["en", "fr"], "en", ["fr"]), { fr: { t1: { text: "<p>Réécrit</p>" } } }, "unless it was written again");
  });
});
