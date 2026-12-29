/* Laying out JSON read only in part. Pure, so tests run it in Node. */

/**
 * Compact JSON, possibly cut anywhere, laid out as JSON.stringify(v, null, 2) would: what a page shows of a value it
 * only read the start of.
 */
export function prettyHead(json: string): string {
  let out = "";
  let depth = 0;
  let inString = false;
  const line = () => "\n" + "  ".repeat(Math.max(0, depth));
  for (let i = 0; i < json.length; i++) {
    const ch = json[i];
    if (inString) {
      out += ch;
      if (ch === "\\") out += json[++i] ?? "";
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "{" || ch === "[") {
      const close = ch === "{" ? "}" : "]";
      if (json[i + 1] === close) {
        out += ch + close;
        i++;
      } else {
        depth++;
        out += ch + line();
      }
    } else if (ch === "}" || ch === "]") {
      depth--;
      out += line() + ch;
    } else if (ch === ",") out += "," + line();
    else if (ch === ":") out += ": ";
    else out += ch;
  }
  return out;
}
