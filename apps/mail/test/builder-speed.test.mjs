/*
 * How fast the builder's own work is on the longest email it takes (largest-email.mjs): drawing it, checking it, and
 * what a typed letter costs before the browser draws anything. Pure: run directly, without the Worker or a browser.
 * The limits leave room for a slow machine (CI): each is several times what a laptop takes. The browser's side
 * (putting the email in the frame, React) is measured in browser/builder-typing.test.mjs.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createBuilderStore, selectedItem } from "../src/app/components/campaigns/builder/store.ts";
import { findItem, itemsIn } from "../src/app/components/campaigns/builder/model.ts";
import { everyItem } from "../src/lib/campaigns/document/index.ts";
import { emailChecks } from "../src/lib/campaigns/document/checks.ts";
import { renderDocumentEmail } from "../src/lib/campaigns/document/render.ts";
import { templateProblems } from "../src/lib/campaigns/problems.ts";
import { largestEmail, median } from "./largest-email.mjs";

const doc = largestEmail();
const person = { email: "dana@example.com", first_name: "Dana", fields: { plan: "pro", city: "Paris" } };
const labels = new Proxy({}, { get: () => "label" });
const marks = { placeholders: labels, errors: [], logic: { tabs: labels, open: {}, add: labels, addElse: labels, gets: "What Dana gets" } };
const email = (document, more = {}) => ({ subject: "Winter", preview: "", document, imageUrl: "https://img.example", language: "en", eventUrl: () => "#", ...more });
const ms = (n) => `${n.toFixed(2)} ms`;

describe("builder speed: the longest email", () => {
  test("it holds nearly as many items as the builder takes (branches count)", () => {
    const items = everyItem(doc.content);
    const branches = items.flatMap((it) => it.props.branches ?? []);
    assert.ok(items.length + branches.length >= 280, `${items.length} items, ${branches.length} branches`);
  });

  test("drawing it on the canvas (with the builder's marks) takes under 16 ms", () => {
    const took = median(() => renderDocumentEmail(email(doc, { marks }), person));
    assert.ok(took < 16, ms(took));
  });

  test("drawing it as sent and measuring it for Before sending takes under 16 ms", () => {
    const took = median(() => emailChecks(doc, renderDocumentEmail(email(doc, { viewUrl: "#" }), person).html));
    assert.ok(took < 16, ms(took));
  });

  test("finding its mistakes in two languages, done after each save, takes under 25 ms", () => {
    const versions = [
      { language: "en", subject: "", preview: "", words: null },
      { language: "fr", subject: "", preview: "", words: "{}" },
    ];
    const took = median(() => templateProblems({ document: doc, versions, defaultLanguage: "en", fields: ["plan", "city"] }), 11);
    assert.ok(took < 25, ms(took));
  });
});

describe("builder speed: a letter typed in a setting", () => {
  test("finding blocks by id doesn't walk the email each time: a thousand lookups take under 5 ms", () => {
    const ids = everyItem(doc.content).map((it) => it.props.id);
    findItem(doc.content, ids[0]); // the first lookup of a design reads it once
    const took = median(() => {
      for (let i = 0; i < 1000; i++) findItem(doc.content, ids[i % ids.length]);
    }, 11);
    assert.ok(took < 5, ms(took));
  });

  test("a lookup finds what a walk through the email finds, and a changed design is read again", () => {
    for (const it of everyItem(doc.content)) assert.equal(findItem(doc.content, it.props.id), it);
    assert.equal(findItem(doc.content, "nowhere"), null);
    assert.deepEqual(itemsIn(doc.content), everyItem(doc.content));

    const store = createBuilderStore({ doc, words: {}, defaultLanguage: "en", selected: "bt3" });
    const before = store.get().view.content;
    store.actions.changeSettings("bt3", "Button", { label: "Shop now" });
    const after = store.get().view.content;
    assert.equal(findItem(after, "bt3").props.label, "Shop now");
    assert.equal(findItem(before, "bt3").props.label, "Shop", "the design before the change is unchanged");
    assert.equal(selectedItem(store.get()).props.label, "Shop now");
  });

  test("the change, and the lookups the builder's parts make after it, take under 2 ms", () => {
    const store = createBuilderStore({ doc, words: {}, defaultLanguage: "en", selected: "bt3" });
    const took = median((i) => {
      store.actions.changeSettings("bt3", "Button", { label: `Shop ${i}` });
      // The settings, the canvas, the layers and the shortcuts each look the selected block up.
      for (let n = 0; n < 6; n++) selectedItem(store.get());
    });
    assert.ok(took < 2, ms(took));
  });
});
