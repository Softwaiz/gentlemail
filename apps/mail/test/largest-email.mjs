/*
 * The longest email the builder takes (MAX_BLOCKS items, branches counted): what its speed is measured on. Texts with
 * variables and Liquid, If blocks with two branches, two-column rows with a button, images. Shared by the speed tests.
 */
import { MAX_BLOCKS, parseDocument } from "../src/lib/campaigns/document/index.ts";

const text = (id, html) => ({ type: "Text", props: { id, text: html } });

/** Ten items each: 29 make 290, under the limit of 300. */
function group(i) {
  return [
    text(`t${i}`, `<p>Hello {{ first_name }}, {% if plan == "pro" %}your code is PRO{% else %}go Pro{% endif %}. Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor.</p>`),
    {
      type: "If",
      props: {
        id: `i${i}`,
        branches: [
          { id: `a${i}`, when: { match: "all", rules: [{ field: "city", op: "is", value: "Paris" }] }, content: [text(`pa${i}`, "<p>The open house is in Paris</p>")] },
          { id: `b${i}`, else: true, content: [text(`el${i}`, "<p>Elsewhere</p>")] },
        ],
      },
    },
    { type: "Row", props: { id: `row${i}`, layout: "1-1", one: [text(`c${i}`, "<p>Left {{ city }}</p>")], two: [{ type: "Button", props: { id: `bt${i}`, label: "Shop", href: "https://example.com/?p={{ plan }}" } }] } },
    { type: "Image", props: { id: `im${i}`, src: "https://example.com/a.png", alt: "A picture" } },
  ];
}

export const GROUPS = Math.floor(MAX_BLOCKS / 10) - 1;

/** The document, checked as the app checks a saved one. */
export function largestEmail() {
  const parsed = parseDocument({ root: { props: {} }, content: Array.from({ length: GROUPS }, (_, i) => group(i)).flat() });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

/**
 * How long `fn` takes: the median of `runs` timings, after a few runs to warm up; the best of three such rounds, so a
 * moment when the machine is busy elsewhere doesn't fail a test. Code that got slower is slow in every round.
 */
export function median(fn, runs = 31) {
  for (let i = 0; i < 5; i++) fn(i);
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    const times = [];
    for (let i = 0; i < runs; i++) {
      const at = performance.now();
      fn(i);
      times.push(performance.now() - at);
    }
    best = Math.min(best, times.sort((a, b) => a - b)[runs >> 1]);
  }
  return best;
}
