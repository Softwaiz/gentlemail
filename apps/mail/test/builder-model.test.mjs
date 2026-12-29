// What the email builder does to a design when blocks are dragged (PRD 36, phase 2): nothing is lost, nothing is copied.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { insert, relocate } from "../src/app/components/campaigns/builder/model.ts";

const text = (id) => ({ type: "Text", props: { id, text: `<p>${id}</p>` } });
const row = (id, one = [], two = []) => ({ type: "Row", props: { id, layout: "1-1", one, two, three: [], four: [] } });
const ids = (list) => list.map((it) => it.props.id);
const design = () => [text("a"), row("r", [text("x"), text("y")], []), text("b"), text("c")];

describe("builder: moving blocks", () => {
  test("in the email, up and down, counted as before the move", () => {
    assert.deepEqual(ids(relocate(design(), "c", { at: 0 })), ["c", "a", "r", "b"]);
    assert.deepEqual(ids(relocate(design(), "a", { at: 3 })), ["r", "b", "a", "c"]);
    assert.deepEqual(ids(relocate(design(), "a", { at: 4 })), ["r", "b", "c", "a"]);
    assert.deepEqual(ids(relocate(design(), "r", { at: 4 })), ["a", "b", "c", "r"], "a row moves with its blocks");
    assert.deepEqual(ids(relocate(design(), "r", { at: 4 }).at(-1).props.one), ["x", "y"]);
  });

  test("dropped where it already is, nothing changes", () => {
    const d = design();
    assert.equal(relocate(d, "b", { at: 2 }), d);
    assert.equal(relocate(d, "b", { at: 3 }), d);
    assert.equal(relocate(d, "x", { row: "r", slot: "one", at: 1 }), d);
  });

  test("into a column, out of it, and between columns", () => {
    const into = relocate(design(), "b", { row: "r", slot: "one", at: 1 });
    assert.deepEqual(ids(into), ["a", "r", "c"]);
    assert.deepEqual(ids(into[1].props.one), ["x", "b", "y"]);
    const out = relocate(design(), "y", { at: 0 });
    assert.deepEqual(ids(out), ["y", "a", "r", "b", "c"]);
    assert.deepEqual(ids(out[2].props.one), ["x"]);
    const across = relocate(design(), "x", { row: "r", slot: "two", at: 0 });
    assert.deepEqual(ids(across[1].props.one), ["y"]);
    assert.deepEqual(ids(across[1].props.two), ["x"]);
    const down = relocate(design(), "x", { row: "r", slot: "one", at: 2 });
    assert.deepEqual(ids(down[1].props.one), ["y", "x"]);
  });

  test("a row never goes into a column, its own or another's", () => {
    const d = [...design(), row("s")];
    assert.equal(relocate(d, "r", { row: "s", slot: "one", at: 0 }), d);
    assert.equal(relocate(d, "r", { row: "r", slot: "two", at: 0 }), d);
    assert.equal(insert(d, { row: "s", slot: "one" }, row("new")), d);
  });

  test("an unknown block or column changes nothing", () => {
    const d = design();
    assert.equal(relocate(d, "nope", { at: 0 }), d);
    assert.equal(insert(d, { row: "r", slot: "five" }, text("n")), d);
  });

  test("a new block from the panel goes where it was dropped in a column, or at its end", () => {
    assert.deepEqual(ids(insert(design(), { row: "r", slot: "one", at: 0 }, text("n"))[1].props.one), ["n", "x", "y"]);
    assert.deepEqual(ids(insert(design(), { row: "r", slot: "one" }, text("n"))[1].props.one), ["x", "y", "n"]);
  });
});
