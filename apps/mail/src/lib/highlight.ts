import { createHighlighterCore, type HighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

/*
 * Colors for the code samples in the app (API & webhooks), worked out on the server with Shiki: the page arrives
 * colored, and no highlighter is sent to the browser. Only the languages and the one theme used, with the
 * JavaScript regex engine (no WebAssembly). The result is plain data, drawn as spans by <Code>, never as HTML.
 */

export type CodeLang = "typescript" | "shellscript" | "http";
/** One line is a list of pieces of text; `color` is left out where it's the block's own text color. */
export type CodeToken = { content: string; color?: string; fontStyle?: number };
export type CodeTokens = CodeToken[][];

const THEME = "github-dark-default";

let highlighter: Promise<HighlighterCore> | undefined;
/** Loaded once per Worker; if loading fails, the next call tries again instead of keeping the failure. */
const load = () =>
  (highlighter ??= createHighlighterCore({
    themes: [import("shiki/themes/github-dark-default.mjs")],
    langs: [import("shiki/langs/typescript.mjs"), import("shiki/langs/shellscript.mjs"), import("shiki/langs/http.mjs")],
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  }).catch((e) => {
    highlighter = undefined;
    throw e;
  }));

/** The code split into colored pieces, line by line. If highlighting fails, the plain text (one piece per line). */
export async function highlight(code: string, lang: CodeLang): Promise<CodeTokens> {
  try {
    const { tokens, fg } = (await load()).codeToTokens(code, { lang, theme: THEME });
    return tokens.map((line) =>
      line.map(({ content, color, fontStyle }) => ({
        content,
        ...(color && color.toLowerCase() !== fg?.toLowerCase() && { color }),
        ...(fontStyle ? { fontStyle } : {}),
      })),
    );
  } catch (e) {
    console.error("highlight", e);
    return code.split("\n").map((content) => [{ content }]);
  }
}
