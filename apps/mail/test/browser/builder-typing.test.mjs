/*
 * Typing in the builder, in a real browser: headless Chrome opens the built app (served by Miniflare) on the longest
 * email the builder takes, types at a person's pace into a block's setting and into a text on the canvas, and times
 * each key from the key press to the next frame drawn. Skipped when no Chrome is installed (CHROME points to one).
 *
 * The limits are loose on purpose (a CI machine is slower than a laptop, and timings vary): they catch typing that got
 * much slower. What doesn't depend on the machine is checked exactly: the email never goes into the frame inside a
 * key's own frame, so a long email can't hold a letter back, and the email still follows what's typed.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { q, sha256, startWorker } from "../harness.mjs";
import { largestEmail } from "../largest-email.mjs";

/** The Chrome to drive: CHROME, else the first one found. */
function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    try {
      return execFileSync("which", [name], { encoding: "utf8" }).trim();
    } catch {}
  }
  return null;
}

const CHROME = findChrome();
const SESSION = "session-typing";
const TYPED = "Shop the winter sale now";
/** How long a person takes between two keys, roughly. */
const PACE = 120;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** The DevTools protocol over a WebSocket: send(method, params) answers with the result. */
async function devtools(port) {
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    await sleep(100);
    try {
      page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page");
    } catch {}
  }
  if (!page) throw new Error("Chrome didn't start");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => socket.addEventListener("open", r));
  let id = 0;
  const waiting = new Map();
  socket.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    if (d.id && waiting.has(d.id)) waiting.get(d.id)(d), waiting.delete(d.id);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      waiting.set(n, (d) => (d.error ? reject(new Error(`${method}: ${d.error.message}`)) : resolve(d.result)));
      socket.send(JSON.stringify({ id: n, method, params }));
    });
  const js = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${expression.slice(0, 80)}…: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };
  const until = async (expression, ms = 20000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await js(expression).catch(() => false)) return true;
    throw new Error(`waited for ${expression.slice(0, 100)}`);
  };
  const key = async (k, extra = {}) => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, ...extra });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, ...extra });
  };
  return { send, js, until, key, close: () => socket.close() };
}

let mf, chrome, profile, page, base;

before(async () => {
  if (!CHROME) return;
  const t = Date.now();
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  ({ mf } = await startWorker(
    [
      `INSERT INTO users (id, email, name, password_hash, role, can_campaign, created_at) VALUES ('ut', 'typist@alpha.test', 'Tia', 'x', 'member', 1, ${t});`,
      `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (${q(sha256(SESSION))}, 'ut', ${t + 3600e3}, ${t});`,
      `INSERT INTO campaigns (id, number, name, default_language, created_by, created_at, updated_at, document) VALUES ('long', 1, 'Long email', 'en', 'ut', ${t}, ${t}, ${q(JSON.stringify(largestEmail()))});`,
      `INSERT INTO campaign_versions (campaign_id, language, subject, updated_at) VALUES ('long', 'en', 'Winter', ${t});`,
    ].join("\n"),
    { served: port, bindings: { PUBLIC_URL: base } },
  ));
  await mf.ready;

  const debug = await freePort();
  profile = mkdtempSync(join(tmpdir(), "gentlemail-chrome-"));
  // CI machines don't allow Chrome's sandbox; the page is our own, on this machine.
  const flags = [`--remote-debugging-port=${debug}`, `--user-data-dir=${profile}`, "--headless=new", "--window-size=1500,900", "--no-first-run", "--no-default-browser-check", ...(process.env.CI ? ["--no-sandbox"] : [])];
  chrome = spawn(CHROME, [...flags, "about:blank"], { stdio: "ignore" });
  page = await devtools(debug);
  await page.send("Network.enable");
  await page.send("Network.setCookie", { name: "kb_session", value: SESSION, url: base, httpOnly: true });
});

after(async () => {
  page?.close();
  chrome?.kill();
  await mf?.dispose();
  if (profile) rmSync(profile, { recursive: true, force: true });
});

/** Opens the long email's builder and selects a block on the canvas, as a click does. */
async function openAndSelect(block) {
  await page.send("Page.navigate", { url: `${base}/campaigns/long/design` });
  try {
    await page.until(`!!document.querySelector("iframe")?.contentDocument?.querySelector('[data-block="${block}"]')`, 30000);
  } catch (e) {
    throw new Error(`${e.message}; the page: ${await page.js("location.href + ' ' + document.title + ' ' + document.body.innerText.slice(0, 300)")}`);
  }
  await sleep(500); // the frame's own listeners, set when it has loaded
  const click = () => page.js(`document.querySelector("iframe").contentDocument.querySelector('[data-block="${block}"]').dispatchEvent(new MouseEvent("click", { bubbles: true }))`);
  await click();
  return click;
}

/**
 * Types TYPED at a person's pace and returns, for each key, how long it took to reach the screen (from the key press
 * to the next frame drawn) and how many times the email went into the frame in that time; and how many times the
 * canvas read a new email (one parse per email drawn) while typing.
 */
async function typeAndTime() {
  await page.js(`(() => {
    window.__keys = []; window.__swaps = 0; window.__parses = 0;
    const parse = DOMParser.prototype.parseFromString;
    DOMParser.prototype.parseFromString = function (...a) { window.__parses++; return parse.apply(this, a); };
    const frame = document.querySelector("iframe").contentWindow;
    const importNode = frame.Document.prototype.importNode;
    frame.Document.prototype.importNode = function (...a) { window.__swaps++; return importNode.apply(this, a); };
    const probe = () => {
      const at = performance.now(), swaps = window.__swaps;
      requestAnimationFrame(() => setTimeout(() => window.__keys.push({ took: performance.now() - at, swaps: window.__swaps - swaps }), 0));
    };
    document.addEventListener("keydown", probe, true);
    frame.document.addEventListener("keydown", probe, true);
  })()`);
  for (const ch of TYPED) {
    await page.key(ch, { text: ch, unmodifiedText: ch });
    await sleep(PACE);
  }
  await sleep(1000);
  const keys = await page.js("window.__keys");
  const took = keys.map((k) => k.took).sort((a, b) => a - b);
  return { keys, median: took[took.length >> 1], worst: took.at(-1), parses: await page.js("window.__parses") };
}

const frameText = `document.querySelector("iframe").contentDocument.body.textContent`;

describe("builder typing, in a browser, on the longest email", { skip: !CHROME && "no Chrome installed (set CHROME to one)" }, () => {
  test("a key typed in a block's setting reaches the screen without waiting for the email", async () => {
    await openAndSelect("bt0");
    // The button's Label, emptied, so it holds only what's typed.
    await page.until(`(() => {
      const label = [...document.querySelectorAll("aside label")].find((l) => l.offsetParent && l.textContent.trim() === "Label");
      const input = label && (document.getElementById(label.htmlFor) ?? label.parentElement.querySelector("input"));
      if (!input) return false;
      input.focus(); input.select(); return true;
    })()`);
    await page.key("Backspace", { code: "Backspace", windowsVirtualKeyCode: 8 });
    await sleep(500);

    const { keys, median, worst } = await typeAndTime();
    assert.equal(keys.length, TYPED.length, "every key was timed");
    const held = keys.filter((k) => k.swaps > 0);
    assert.equal(held.length, 0, `${held.length} keys waited for the email to go into the frame`);
    assert.ok(median < 100, `median ${median.toFixed(0)} ms, worst ${worst.toFixed(0)} ms`);
    // The email follows: the button on the canvas says what was typed.
    await page.until(`${frameText}.includes(${JSON.stringify(TYPED)})`, 5000);
  });

  test("a key typed in a text on the canvas reaches the screen quickly, without drawing the email again", async () => {
    const click = await openAndSelect("t1");
    await sleep(300);
    await click(); // a second click on the selected text starts typing in it
    await page.until(`!!document.querySelector("iframe").contentDocument.querySelector("[contenteditable]")`);

    const { keys, median, worst, parses } = await typeAndTime();
    assert.equal(keys.length, TYPED.length, "every key was timed");
    assert.equal(parses, 0, "the email isn't drawn again for each letter: the editor shows it");
    assert.ok(median < 100, `median ${median.toFixed(0)} ms, worst ${worst.toFixed(0)} ms`);
    assert.ok((await page.js(`document.querySelector("iframe").contentDocument.querySelector("[contenteditable]").textContent`)).includes(TYPED));
    // Escape ends the typing: the email is drawn again, with the words typed, as it will be sent.
    await page.key("Escape", { code: "Escape", windowsVirtualKeyCode: 27 });
    await page.until(`!document.querySelector("iframe").contentDocument.querySelector("[contenteditable]") && ${frameText}.includes(${JSON.stringify(TYPED)})`, 5000);
  });
});
