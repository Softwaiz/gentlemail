// How the builder's colour picker reads a code being typed: a whole six-digit code at once, three digits only once
// the field is left, never a colour made from the start of one.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { full, typedColour } from "../src/app/components/campaigns/builder/colour.ts";

describe("a colour code being typed", () => {
  test("the start of a code is no colour yet: #ebf is not taken as #eebbff while typing", () => {
    for (const t of ["", "#", "#e", "#eb", "#ebf", "#ebff", "#ebff0", "ebf"]) assert.equal(typedColour(t, false), null, t);
  });

  test("six digits count at once, with or without #, in any case", () => {
    assert.equal(typedColour("#ebff01", false), "#ebff01");
    assert.equal(typedColour("EBFF01", false), "#ebff01");
    assert.equal(typedColour("  #080B10 ", false), "#080b10");
  });

  test("three digits count once the field is left, written out whole", () => {
    assert.equal(typedColour("#f80", true), "#ff8800");
    assert.equal(typedColour("F80", true), "#ff8800");
    assert.equal(full("#ABC"), "#aabbcc");
  });

  test("what isn't a code is no colour, even once the field is left", () => {
    for (const t of ["#12", "#12345", "#1234567", "#ggg", "red", "#ebff01x"]) assert.equal(typedColour(t, true), null, t);
  });
});
