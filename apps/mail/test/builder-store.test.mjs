/*
 * The email builder's shared state (PRD 36): undo and redo, typing as one step, words per language, what selecting opens,
 * and saving a moment after a change. Pure: run directly, without the Worker or a browser.
 */
import assert from "node:assert/strict";
import { beforeEach, describe, mock, test } from "node:test";
import { RETRY_AFTER, SAVE_AFTER, createAutosave } from "../src/app/components/campaigns/builder/autosave.ts";
import { MERGE_WITHIN, createBuilderStore, selectedItem } from "../src/app/components/campaigns/builder/store.ts";
import { parseDocument } from "../src/lib/campaigns/document/index.ts";

const text = (id) => ({ type: "Text", props: { id, text: `<p>${id}</p>` } });
const image = { type: "Image", props: { id: "pic", src: "cropped", original: "whole", fit: "cover", alt: "" } };
const when = { match: "all", rules: [{ field: "plan", op: "is", value: "pro" }], liquid: "" };
const nested = {
  type: "If",
  props: { id: "outer", branches: [{ id: "o1", when, content: [text("in-o1")] }, { id: "o2", else: true, content: [{ type: "If", props: { id: "inner", branches: [{ id: "i1", when, content: [] }, { id: "i2", else: true, content: [text("deep")] }] } }] }] },
};
const parsed = parseDocument({ root: { props: {} }, content: [text("a"), text("b"), image, nested] });
assert.ok(parsed.ok, parsed.error);
const make = (more = {}) => createBuilderStore({ doc: parsed.value, words: {}, defaultLanguage: "en", ...more });
const ids = (store) => store.get().now.doc.content.map((it) => it.props.id);
const wordsOf = (store, id = "a") => store.get().view.content.find((it) => it.props.id === id).props.text;

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
});

describe("builder: undo and redo", () => {
  test("each change is a step; a new one after undo drops what could be redone", () => {
    const s = make();
    const [first] = [s.get().now];
    s.actions.remove("a");
    s.actions.remove("b");
    assert.deepEqual(ids(s), ["pic", "outer"]);
    s.actions.undo();
    assert.deepEqual(ids(s), ["b", "pic", "outer"]);
    s.actions.undo();
    assert.equal(s.get().now, first, "all the way back is the design it started from");
    s.actions.undo();
    assert.equal(s.get().now, first, "nothing left to undo changes nothing");
    s.actions.redo();
    assert.deepEqual(ids(s), ["b", "pic", "outer"]);
    s.actions.add(text("new"));
    assert.equal(s.get().next.length, 0);
    s.actions.redo();
    assert.deepEqual(ids(s), ["b", "pic", "outer", "new"]);
  });

  test("typing in a text is one step until a pause, another text, or undo", () => {
    const s = make();
    for (const t of ["<p>W</p>", "<p>Wa</p>", "<p>Wax</p>"]) {
      s.actions.typeText("a", t);
      mock.timers.tick(MERGE_WITHIN - 1);
    }
    assert.equal(s.get().past.length, 1);
    mock.timers.tick(1);
    s.actions.typeText("a", "<p>Waxed</p>");
    assert.equal(s.get().past.length, 2, "a pause starts a new step");
    s.actions.typeText("b", "<p>B</p>");
    s.actions.typeText("a", "<p>Waxed!</p>");
    assert.equal(s.get().past.length, 4, "another text's words are their own step");
    s.actions.undo();
    s.actions.typeText("a", "<p>Oiled</p>");
    s.actions.undo();
    assert.equal(wordsOf(s), "<p>Waxed</p>", "typing after undo never joins the step undone");
  });

  test("a quiet change is no step of its own, and keeps what can be redone", () => {
    const s = make();
    s.actions.remove("a");
    s.actions.remove("b");
    s.actions.undo();
    const { past, next } = s.get();
    s.actions.changeBlock("pic", { src: "cropped-again" }, { quiet: true });
    assert.equal(s.get().past, past);
    assert.equal(s.get().next, next);
    assert.equal(s.get().now.doc.content.find((it) => it.props.id === "pic").props.src, "cropped-again");
  });

  test("a hundred steps are kept, no more", () => {
    const s = make();
    for (let i = 0; i < 130; i++) s.actions.changeBlock("a", { above: i });
    assert.equal(s.get().past.length, 100);
  });
});

describe("builder: languages", () => {
  test("words written in another language stay in it; the rest is shared", () => {
    const s = make();
    s.actions.setLanguage("fr");
    s.actions.typeText("a", "<p>Bonjour</p>");
    s.actions.changeSettings("pic", "Image", { alt: "Une chaise", radius: 12 });
    assert.equal(wordsOf(s), "<p>Bonjour</p>");
    s.actions.setLanguage("en");
    assert.equal(wordsOf(s), "<p>a</p>");
    const pic = s.get().view.content.find((it) => it.props.id === "pic").props;
    assert.deepEqual([pic.alt, pic.radius], ["", 12]);
    assert.deepEqual(s.get().now.words, { fr: { a: { text: "<p>Bonjour</p>" }, pic: { alt: "Une chaise" } } });
  });

  test("an image going back to whole shows its original", () => {
    const s = make();
    s.actions.changeSettings("pic", "Image", { fit: "contain" });
    assert.equal(s.get().now.doc.content.find((it) => it.props.id === "pic").props.src, "whole");
  });
});

describe("builder: what's selected and shown", () => {
  test("a block inside branches opens each of them; seeing it as someone else goes back to theirs", () => {
    const s = make();
    s.actions.select("deep");
    assert.deepEqual(s.get().opened, { outer: "o2", inner: "i2" });
    s.actions.seePerson(1);
    assert.deepEqual(s.get().opened, {});
    assert.equal(s.get().selected, "deep");
    assert.deepEqual(make({ selected: "in-o1" }).get().opened, { outer: "o1" }, "from the start too");
  });

  test("a new branch opens and its block stays selected", () => {
    const s = make();
    s.actions.addBranch("outer");
    const { opened, selected, now } = s.get();
    const branches = now.doc.content.find((it) => it.props.id === "outer").props.branches;
    assert.equal(branches.length, 3);
    assert.equal(opened.outer, branches[1].id);
    assert.equal(selected, "outer");
  });

  test("a block whose adding is undone is no longer the selected one", () => {
    const s = make();
    s.actions.add(text("new"));
    assert.equal(selectedItem(s.get()).props.id, "new");
    s.actions.undo();
    assert.equal(selectedItem(s.get()), null);
  });

  test("on a phone, a layer picked opens its settings in the sheet", () => {
    const s = make();
    s.actions.setPhonePanel("layers");
    s.actions.selectLayer("a");
    assert.equal(s.get().phonePanel, "settings");
  });

  test("nobody is told when nothing changes, and the view stays the same object when the design does", () => {
    const s = make();
    let told = 0;
    s.subscribe(() => told++);
    const { view } = s.get();
    s.actions.select(null);
    s.actions.setDevice("computer");
    assert.equal(told, 0);
    s.actions.setDevice("phone");
    s.actions.select("a");
    assert.equal(told, 2);
    assert.equal(s.get().view, view);
  });
});

describe("builder: saving", () => {
  /** A server answered by hand: `answers[i]` settles the i-th save. */
  const saving = () => {
    const s = make();
    const saved = [];
    const answers = [];
    const errors = [];
    const auto = createAutosave(s, {
      save: (d) => (saved.push(d), new Promise((ok, no) => answers.push({ ok, no }))),
      problemsIn: () => [],
      offline: () => "offline",
      onError: (e) => errors.push(e),
    });
    const stop = auto.start();
    return { s, saved, answers, errors, auto, stop };
  };
  const settle = () => new Promise((r) => setImmediate(r));

  test("once, a moment after the last change; undo is saved too", async () => {
    const { s, saved, answers } = saving();
    s.actions.remove("a");
    assert.equal(s.get().saved, "unsaved");
    mock.timers.tick(SAVE_AFTER - 1);
    s.actions.remove("b");
    mock.timers.tick(SAVE_AFTER - 1);
    assert.equal(saved.length, 0);
    mock.timers.tick(1);
    assert.equal(saved.length, 1);
    assert.equal(saved[0], s.get().now);
    assert.equal(s.get().saved, "saving");
    answers[0].ok({ ok: true });
    await settle();
    assert.equal(s.get().saved, "saved");
    s.actions.undo();
    mock.timers.tick(SAVE_AFTER);
    assert.equal(saved.length, 2);
  });

  test("selecting, or changing device or language, saves nothing", () => {
    const { s, saved } = saving();
    s.actions.select("a");
    s.actions.setDevice("phone");
    s.actions.setLanguage("fr");
    mock.timers.tick(SAVE_AFTER * 2);
    assert.equal(saved.length, 0);
    assert.equal(s.get().saved, "saved");
  });

  test("a change made while saving isn't called saved; the next save waits for the answer, then sends the newest design", async () => {
    const { s, saved, answers } = saving();
    s.actions.remove("a");
    mock.timers.tick(SAVE_AFTER);
    s.actions.remove("b");
    answers[0].ok({ ok: true });
    await settle();
    assert.equal(s.get().saved, "unsaved");
    // A slow save is on its way; two more changes come.
    mock.timers.tick(SAVE_AFTER);
    assert.equal(saved.length, 2);
    s.actions.remove("pic");
    mock.timers.tick(SAVE_AFTER);
    await settle();
    assert.equal(saved.length, 2, "nothing more is sent while a save is on its way: an older design can't land after a newer one");
    answers[1].ok({ ok: true });
    await settle();
    assert.equal(saved.length, 3, "then the newest design");
    assert.equal(saved[2], s.get().now);
    assert.equal(s.get().saved, "saving");
    answers[2].ok({ ok: true });
    await settle();
    assert.equal(s.get().saved, "saved");
  });

  test("Send a test while a save is on its way: its own save goes after, with the newest design", async () => {
    const { s, saved, answers, auto } = saving();
    s.actions.remove("a");
    mock.timers.tick(SAVE_AFTER);
    s.actions.remove("b");
    const done = auto.saveNow();
    await settle();
    assert.equal(saved.length, 1);
    answers[0].ok({ ok: true });
    await settle();
    assert.equal(saved.length, 2);
    assert.equal(saved[1], s.get().now);
    answers[1].ok({ ok: true });
    assert.equal(await done, true);
  });

  test("a failure is said once and tried again until it's saved", async () => {
    const { s, saved, answers, errors } = saving();
    s.actions.remove("a");
    mock.timers.tick(SAVE_AFTER);
    answers[0].no(new Error("network"));
    await settle();
    assert.equal(s.get().saved, "failed");
    mock.timers.tick(RETRY_AFTER);
    answers[1].ok({ ok: false, error: "offline" });
    await settle();
    assert.deepEqual(errors, ["offline"]);
    mock.timers.tick(RETRY_AFTER);
    answers[2].ok({ ok: true });
    await settle();
    assert.equal(s.get().saved, "saved");
    assert.equal(saved.length, 3);
  });

  test("Send a test saves at once, and says whether it worked", async () => {
    const { s, saved, answers, auto } = saving();
    s.actions.remove("a");
    const done = auto.saveNow();
    assert.equal(saved.length, 1);
    answers[0].ok({ ok: true });
    assert.equal(await done, true);
    mock.timers.tick(SAVE_AFTER * 2);
    assert.equal(saved.length, 1, "not a second time");
  });

  test("closed: nothing more is saved", () => {
    const { s, saved, stop } = saving();
    s.actions.remove("a");
    stop();
    mock.timers.tick(SAVE_AFTER + RETRY_AFTER);
    assert.equal(saved.length, 0);
  });
});

describe("builder: what the canvas draws", () => {
  test("words typed on the canvas change the design, not what the canvas draws: the editor shows them already", () => {
    const store = make();
    const drawn = store.get().canvas;
    store.actions.typeText("a", "<p>Typed</p>");
    assert.equal(wordsOf(store), "<p>Typed</p>", "the design has them (saved, undone)");
    assert.equal(store.get().canvas, drawn, "the canvas isn't drawn again for a letter");
    store.actions.showTyped();
    assert.equal(store.get().canvas, store.get().view, "the typing ended: it catches up");
  });

  test("in another language too", () => {
    const store = make({ defaultLanguage: "en" });
    store.actions.setLanguage("fr");
    const drawn = store.get().canvas;
    assert.equal(drawn, store.get().view, "a language changed: drawn again");
    store.actions.typeText("a", "<p>Bonjour</p>");
    assert.equal(store.get().canvas, drawn);
    assert.equal(wordsOf(store), "<p>Bonjour</p>");
  });

  test("any other change while typing, undo included, is drawn with the words typed so far", () => {
    const store = make();
    store.actions.typeText("a", "<p>Typed</p>");
    store.actions.changeBlock("b", { text: "<p>Other</p>" });
    assert.equal(store.get().canvas, store.get().view);
    store.actions.typeText("a", "<p>Typed more</p>");
    store.actions.undo();
    assert.equal(store.get().canvas, store.get().view);
    assert.equal(store.get().canvas.content.find((it) => it.props.id === "a").props.text, "<p>Typed</p>");
  });
});

describe("builder: a table edited on the canvas", () => {
  const tableDoc = parseDocument({
    root: { props: {} },
    content: [{ type: "Table", props: { id: "t", header: true, cells: [["Item", "Price"], ["Chair", "120"], ["Lamp", "80"]] } }],
  });
  assert.ok(tableDoc.ok, tableDoc.error);
  // French has the first two rows translated, the last left to the English words.
  const fr = { t: { cells: [["Article", "Prix"], ["Chaise", "120"]] } };
  const table = (more = {}) => createBuilderStore({ doc: tableDoc.value, words: { fr }, defaultLanguage: "en", selected: "t", ...more });
  const cells = (s) => s.get().now.doc.content[0].props.cells;
  const french = (s) => {
    s.actions.setLanguage("fr");
    const shown = s.get().view.content[0].props.cells;
    s.actions.setLanguage("en");
    return shown;
  };

  test("a row above or below, a column before or after: empty, where asked, in every language", () => {
    const s = table();
    assert.ok(s.actions.changeTable("t", { kind: "addRow", at: 2 }));
    assert.deepEqual(cells(s), [["Item", "Price"], ["Chair", "120"], ["", ""], ["Lamp", "80"]]);
    assert.deepEqual(french(s), [["Article", "Prix"], ["Chaise", "120"], ["", ""], ["Lamp", "80"]], "French moves with it; Lamp still shows the English words");
    assert.ok(s.actions.changeTable("t", { kind: "addColumn", at: 1 }));
    assert.deepEqual(cells(s)[0], ["Item", "", "Price"]);
    assert.deepEqual(french(s)[1], ["Chaise", "", "120"]);
  });

  test("removing a row or a column takes its words in every language; at least one of each stays", () => {
    const s = table();
    assert.ok(s.actions.changeTable("t", { kind: "removeRow", at: 0 }));
    assert.deepEqual(cells(s), [["Chair", "120"], ["Lamp", "80"]], "the next row is the header now");
    assert.deepEqual(french(s), [["Chaise", "120"], ["Lamp", "80"]]);
    assert.ok(s.actions.changeTable("t", { kind: "removeColumn", at: 1 }));
    assert.ok(s.actions.changeTable("t", { kind: "removeColumn", at: 0 }) === false, "the last column stays");
    assert.ok(s.actions.changeTable("t", { kind: "removeRow", at: 0 }));
    assert.ok(s.actions.changeTable("t", { kind: "removeRow", at: 0 }) === false, "the last row stays");
    assert.deepEqual(cells(s), [["Lamp"]]);
  });

  test("at most 30 rows and 6 columns", () => {
    const s = table();
    for (let i = 0; i < 3; i++) assert.ok(s.actions.changeTable("t", { kind: "addColumn", at: 0 }));
    assert.equal(cells(s)[0].length, 5);
    assert.ok(s.actions.changeTable("t", { kind: "addColumn", at: 0 }));
    assert.equal(s.actions.changeTable("t", { kind: "addColumn", at: 0 }), false);
    while (cells(s).length < 30) assert.ok(s.actions.changeTable("t", { kind: "addRow", at: 1 }));
    assert.equal(s.actions.changeTable("t", { kind: "addRow", at: 1 }), false);
  });

  test("moving a row or a column moves its words in every language", () => {
    const s = table();
    assert.ok(s.actions.changeTable("t", { kind: "moveRow", from: 2, to: 1 }));
    assert.deepEqual(cells(s), [["Item", "Price"], ["Lamp", "80"], ["Chair", "120"]]);
    assert.deepEqual(french(s), [["Article", "Prix"], ["Lamp", "80"], ["Chaise", "120"]]);
    assert.ok(s.actions.changeTable("t", { kind: "moveColumn", from: 0, to: 1 }));
    assert.deepEqual(cells(s)[0], ["Price", "Item"]);
    assert.deepEqual(french(s)[0], ["Prix", "Article"]);
    assert.equal(s.actions.changeTable("t", { kind: "moveRow", from: 1, to: 1 }), false, "where it already is: no change, no step");
  });

  test("each change is one step of undo, for the table and its other languages together", () => {
    const s = table();
    const before = s.get().now;
    s.actions.changeTable("t", { kind: "addRow", at: 1 });
    s.actions.changeTable("t", { kind: "moveColumn", from: 1, to: 0 });
    s.actions.undo();
    assert.deepEqual(cells(s)[1], ["", ""]);
    s.actions.undo();
    assert.equal(s.get().now, before);
    assert.deepEqual(french(s), [["Article", "Prix"], ["Chaise", "120"], ["Lamp", "80"]]);
  });

  test("in another language, the shape doesn't change; typing a cell writes that language's words", () => {
    const s = table();
    s.actions.setLanguage("fr");
    assert.equal(s.actions.changeTable("t", { kind: "addRow", at: 1 }), false);
    s.actions.typeCell("t", 2, 0, "Lampe");
    assert.deepEqual(s.get().view.content[0].props.cells[2], ["Lampe", "80"]);
    s.actions.setLanguage("en");
    assert.deepEqual(cells(s)[2], ["Lamp", "80"], "the English words stay");
  });

  test("letters typed in a cell are one step, and the canvas isn't drawn again for them", () => {
    const s = table();
    const drawn = s.get().canvas;
    s.actions.typeCell("t", 1, 0, "C");
    s.actions.typeCell("t", 1, 0, "Ch");
    s.actions.typeCell("t", 1, 0, "Chairs");
    assert.equal(s.get().canvas, drawn);
    assert.equal(cells(s)[1][0], "Chairs");
    s.actions.showTyped();
    assert.equal(s.get().canvas.content[0].props.cells[1][0], "Chairs");
    s.actions.undo();
    assert.equal(cells(s)[1][0], "Chair");
    s.actions.typeCell("t", 9, 0, "nowhere");
    assert.equal(cells(s)[1][0], "Chair", "a cell that isn't there changes nothing");
  });
});

describe("fixes from review: translations that follow the default's changes", () => {
  const inFrench = (s, id) => {
    s.actions.setLanguage("fr");
    const it = s.get().view.content.find((x) => x.props.id === id);
    s.actions.setLanguage("en");
    return it;
  };

  test("a row added to a translated table shows the default's words in French until it's translated", () => {
    const doc = parseDocument({ root: { props: {} }, content: [{ type: "Table", props: { id: "t", header: true, cells: [["Item", "Price"], ["Chair", "120"]] } }] });
    const s = createBuilderStore({ doc: doc.value, words: { fr: { t: { cells: [["Article", "Prix"], ["Chaise", "120"]] } } }, defaultLanguage: "en", selected: "t" });
    assert.ok(s.actions.changeTable("t", { kind: "addRow", at: 2 }));
    s.actions.typeCell("t", 2, 0, "Total");
    s.actions.typeCell("t", 2, 1, "42 €");
    assert.deepEqual(inFrench(s, "t").props.cells, [["Article", "Prix"], ["Chaise", "120"], ["Total", "42 €"]]);
    // Translating one cell of it leaves the other showing the default's words, as they are now.
    s.actions.setLanguage("fr");
    s.actions.typeCell("t", 2, 0, "Total TTC");
    s.actions.setLanguage("en");
    s.actions.typeCell("t", 2, 1, "43 €");
    assert.deepEqual(inFrench(s, "t").props.cells[2], ["Total TTC", "43 €"]);
  });

  test("removing or moving a menu's links in the default language moves every language's words with them", () => {
    const doc = parseDocument({
      root: { props: {} },
      content: [{ type: "Menu", props: { id: "m", items: [{ label: "Shop", href: "https://example.com/shop" }, { label: "Blog", href: "https://example.com/blog" }] } }],
    });
    assert.ok(doc.ok, doc.error);
    const fr = { m: { items: [{ label: "Boutique", href: "https://example.com/fr/shop" }, { label: "Le blog", href: "https://example.com/fr/blog" }] } };
    const s = createBuilderStore({ doc: doc.value, words: { fr }, defaultLanguage: "en", selected: "m" });
    const items = () => s.get().now.doc.content[0].props.items;
    s.actions.changeMenu("m", [items()[1], items()[0]], [1, 0]);
    assert.deepEqual(inFrench(s, "m").props.items.map((i) => i.label), ["Le blog", "Boutique"], "moved");
    s.actions.changeMenu("m", [items()[1]], [1]);
    assert.deepEqual(inFrench(s, "m").props.items, [{ label: "Boutique", href: "https://example.com/fr/shop" }], "the blog's link went, the shop's stayed on its own");
    s.actions.changeMenu("m", [...items(), { label: "News", href: "https://example.com/news" }], [0, -1]);
    assert.deepEqual(inFrench(s, "m").props.items.map((i) => i.label), ["Boutique", "News"], "a new link shows the default's words");
    s.actions.undo();
    assert.equal(inFrench(s, "m").props.items.length, 1, "one step of undo");
  });

  test("a duplicated block, or a row and what's in it, keeps its words in every language", () => {
    const doc = parseDocument({
      root: { props: {} },
      content: [text("a"), { type: "Row", props: { id: "r", layout: "50-50", one: [text("in")], two: [] } }],
    });
    assert.ok(doc.ok, doc.error);
    const s = createBuilderStore({ doc: doc.value, words: { fr: { a: { text: "<p>Bonjour</p>" }, in: { text: "<p>Dedans</p>" } } }, defaultLanguage: "en" });
    s.actions.duplicate("a");
    const copy = s.get().now.doc.content[1].props.id;
    assert.notEqual(copy, "a");
    assert.match(inFrench(s, copy).props.text, /Bonjour/);
    s.actions.duplicate("r");
    const row = s.get().now.doc.content[3];
    assert.notEqual(row.props.id, "r");
    s.actions.setLanguage("fr");
    const shown = s.get().view.content[3].props.one[0];
    s.actions.setLanguage("en");
    assert.notEqual(shown.props.id, "in");
    assert.match(shown.props.text, /Dedans/);
  });
});
