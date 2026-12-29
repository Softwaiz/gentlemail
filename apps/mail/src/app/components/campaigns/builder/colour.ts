/*
 * Colours in the builder's picker: hex codes, and the hue, saturation and brightness the picker's area and slider move.
 */

export type Hsv = { h: number; s: number; v: number };

export const hexOk = (v: string) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim());

/** A code in its six-digit lowercase form: `#EBF` is `#eebbff`. */
export const full = (hex: string) => (hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex).toLowerCase();

/**
 * The colour a typed code means, or null while it means none yet. While typing (`done` false) only six digits count:
 * `#ebf` is often the start of `#ebff01`, and taking it as `#eebbff` would turn the colour, and the code being typed,
 * into one nobody asked for. Once the field is left or Enter is pressed (`done`), three digits count too.
 */
export function typedColour(typed: string, done: boolean): string | null {
  const t = typed.trim();
  const v = t.startsWith("#") ? t : `#${t}`;
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  if (done && /^#[0-9a-f]{3}$/i.test(v)) return full(v);
  return null;
}

export function toHsv(hex: string): Hsv {
  const h6 = full(hex);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h6.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
}

export function toHex({ h, s, v }: Hsv): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255);
  };
  return `#${[f(5), f(3), f(1)].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}
