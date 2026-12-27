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

  test("a change made while saving isn't called saved, whatever order the answers come in", async () => {
    const { s, saved, answers } = saving();
    s.actions.remove("a");
    mock.timers.tick(SAVE_AFTER);
    s.actions.remove("b");
    answers[0].ok({ ok: true });
    await settle();
    assert.equal(s.get().saved, "unsaved");
    mock.timers.tick(SAVE_AFTER);
    s.actions.remove("pic");
    mock.timers.tick(SAVE_AFTER);
    answers[2].ok({ ok: true });
    await settle();
    assert.equal(s.get().saved, "saved");
    answers[1].ok({ ok: false, error: "late" });
    await settle();
    assert.equal(s.get().saved, "saved", "the older save's answer is ignored");
    assert.equal(saved.length, 3);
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
