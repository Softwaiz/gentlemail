"use client";

import { AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Ban, ImageUp, Link2, LoaderCircle, Minus, Plus, TriangleAlert, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { IconButton } from "@/app/components/ui/icon-button";
import { Input } from "@/app/components/ui/input";
import { Textarea } from "@/app/components/ui/textarea";
import { PopoverSheet } from "@/app/components/ui/popover-sheet";
import { Segmented, type SegmentedOption } from "@/app/components/ui/segmented";
import { Slider } from "@/app/components/ui/slider";
import { Switch } from "@/app/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/components/ui/select";
import type { Align, Layout } from "@/lib/campaigns/document";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";
import { type Shape, layoutSplit, readyLayout } from "./model";

/*
 * The builder's own inputs (PRD 36, answer 20): every setting in the right column is one of these. They draw a value
 * and say when it changes; nothing here knows about blocks.
 */

const appear = { duration: 0.2, ease: [0.22, 1, 0.36, 1] } as const;

/** A note under a setting; amber when something is wrong but allowed (an image with no alt text). */
function Note({ warn, children }: { warn?: boolean; children: ReactNode }) {
  return (
    <motion.p
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0, transition: { duration: 0.12 } }}
      transition={appear}
      className={cn("flex gap-1.5 overflow-hidden text-xs [&_svg]:mt-px [&_svg]:size-3.5 [&_svg]:shrink-0", warn ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}
    >
      {warn && <TriangleAlert />}
      <span>{children}</span>
    </motion.p>
  );
}

/** A setting on one line: its name on the left, its input on the right. */
export function InlineField({ label, children, note }: { label: string; children: ReactNode; note?: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex min-h-8 items-center justify-between gap-3 text-sm">
        <span className="min-w-0">{label}</span>
        {children}
      </div>
      {note}
    </div>
  );
}

/** A setting with its name above its input (text, links, wide choices). */
export function StackedField({ label, htmlFor, children, note }: { label: string; htmlFor?: string; children: ReactNode; note?: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={htmlFor} className="text-sm">
        {label}
      </label>
      {children}
      <AnimatePresence initial={false}>{note}</AnimatePresence>
    </div>
  );
}

/* ---------- Text, links ---------- */

export function TextField({ label, value, onChange, placeholder, warn }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; warn?: string }) {
  const id = useId();
  return (
    <StackedField label={label} htmlFor={id} note={warn ? <Note key="warn" warn>{warn}</Note> : null}>
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="h-9" aria-invalid={warn ? true : undefined} />
    </StackedField>
  );
}

/** What a link may be: a web address, an email address, or one with a variable in it ({{url}}). */
export const linkOk = (v: string) => !v.trim() || /^(https?:\/\/\S+|mailto:\S+@\S+|\S*\{\{.+\}\}\S*)$/i.test(v.trim());

export function LinkField({ label, value, onChange, required }: { label: string; value: string; onChange: (v: string) => void; required?: boolean }) {
  const id = useId();
  const [touched, setTouched] = useState(false);
  const warn = !linkOk(value)
    ? t({ id: "builder.link_invalid", message: "Start it with https:// or mailto:, or use a variable." })
    : required && touched && !value.trim()
      ? t({ id: "builder.link_empty", message: "Without a link, the button isn't sent." })
      : "";
  return (
    <StackedField label={label} htmlFor={id} note={warn ? <Note key="warn" warn>{warn}</Note> : null}>
      <span className="relative block">
        <Link2 className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => setTouched(true)}
          placeholder={"https://"}
          spellCheck={false}
          inputMode="url"
          className="h-9 pl-8"
          aria-invalid={warn ? true : undefined}
        />
      </span>
    </StackedField>
  );
}

/* ---------- Choices ---------- */

export function ChoiceField<V extends string>({ label, value, onChange, options, iconOnly, stacked }: { label: string; value: V; onChange: (v: V) => void; options: SegmentedOption<V>[]; iconOnly?: boolean; stacked?: boolean }) {
  const control = <Segmented label={label} value={value} onChange={onChange} options={options} iconOnly={iconOnly} size="sm" className={stacked ? "w-full [&>button]:flex-1" : undefined} />;
  return stacked ? <StackedField label={label}>{control}</StackedField> : <InlineField label={label}>{control}</InlineField>;
}

export function AlignField({ value, onChange }: { value: Align; onChange: (v: Align) => void }) {
  return (
    <ChoiceField
      label={t({ id: "builder.align", message: "Alignment" })}
      value={value}
      onChange={onChange}
      iconOnly
      options={[
        { value: "left", label: t({ id: "builder.align_left", message: "Left" }), icon: <AlignLeft /> },
        { value: "center", label: t({ id: "builder.align_center", message: "Centre" }), icon: <AlignCenter /> },
        { value: "right", label: t({ id: "builder.align_right", message: "Right" }), icon: <AlignRight /> },
      ]}
    />
  );
}

export function ToggleField({ label, checked, onChange, note }: { label: string; checked: boolean; onChange: (v: boolean) => void; note?: string }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <div className="flex min-h-8 items-center justify-between gap-3 text-sm">
        <label htmlFor={id} className="min-w-0 cursor-pointer">
          {label}
        </label>
        <Switch id={id} checked={checked} onCheckedChange={onChange} />
      </div>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

/* ---------- Numbers ---------- */

/** A number typed in a small box, kept within its bounds when the box is left. */
function NumberBox({ label, value, onChange, min, max, unit }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; unit?: string }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Number(draft);
    const v = Number.isFinite(n) && draft.trim() !== "" ? Math.min(max, Math.max(min, Math.round(n))) : value;
    setDraft(String(v));
    if (v !== value) onChange(v);
  };
  return (
    <span className="flex h-8 items-center gap-1 rounded-md bg-foreground/[0.06] px-2 text-xs transition-colors focus-within:bg-foreground/[0.1] focus-within:ring-2 focus-within:ring-ring/50">
      <input
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(n) && n >= min && n <= max) onChange(Math.round(n));
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const v = Math.min(max, Math.max(min, value + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1)));
            onChange(v);
          }
        }}
        aria-label={label}
        inputMode="numeric"
        className="w-[4ch] bg-transparent text-right tabular-nums outline-none"
      />
      {unit && <span className="text-muted-foreground">{unit}</span>}
    </span>
  );
}

/** A number with a slider and a box to type it. */
export function NumberField({ label, value, onChange, min, max, step = 1, unit = "px" }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; unit?: string }) {
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span>{label}</span>
        <NumberBox label={label} value={value} onChange={onChange} min={min} max={max} unit={unit} />
      </div>
      <Slider min={min} max={max} step={step} value={[value]} onValueChange={([v]) => onChange(v)} aria-label={label} />
    </div>
  );
}

/** Space above and below a block, side by side. */
export function AroundField({ above, below, onChange }: { above: number; below: number; onChange: (v: { above: number; below: number }) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3 text-sm">
      {(
        [
          ["above", t({ id: "builder.above", message: "Above" }), above],
          ["below", t({ id: "builder.below", message: "Below" }), below],
        ] as const
      ).map(([key, label, v]) => (
        <div key={key} className="flex items-center justify-between gap-2">
          <span>{label}</span>
          <NumberBox label={label} value={v} onChange={(n) => onChange({ above, below, [key]: n })} min={0} max={96} unit="px" />
        </div>
      ))}
    </div>
  );
}

/* ---------- Colour ---------- */

type Hsv = { h: number; s: number; v: number };
const hexOk = (v: string) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim());
const full = (hex: string) => (hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex).toLowerCase();

function toHsv(hex: string): Hsv {
  const h6 = full(hex);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h6.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
}

function toHex({ h, s, v }: Hsv): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255);
  };
  return `#${[f(5), f(3), f(1)].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

/** Follows a pointer over an element, as 0 to 1 across and down, from press to release. */
function useDrag(onMove: (x: number, y: number) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    onMove(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
  };
  return {
    ref,
    onPointerDown: (e: React.PointerEvent) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      move(e);
    },
    onPointerMove: (e: React.PointerEvent) => e.buttons && move(e),
  };
}

const PRESETS = ["#000000", "#222222", "#555555", "#999999", "#e5e5e5", "#ffffff", "#d92d20", "#e0a458", "#f2c94c", "#6a994e", "#1a56db", "#3d5a80", "#7c3aed", "#db2777"];

/** The picker in the popover: saturation and brightness, the hue, the code, and swatches (the email's colours first). */
function ColourPicker({ value, onChange, swatches, allowNone }: { value: string; onChange: (v: string) => void; swatches: string[]; allowNone?: boolean }) {
  const [hsv, setHsv] = useState<Hsv>(() => toHsv(hexOk(value) ? value : "#000000"));
  const [code, setCode] = useState(value);
  // From outside (a swatch, undo), the picker follows; while dragging, its own HSV stays (grey keeps its hue).
  useEffect(() => {
    setCode(value);
    if (hexOk(value) && toHex(hsv) !== full(value)) setHsv(toHsv(value));
  }, [value]);
  const set = (next: Hsv) => {
    setHsv(next);
    onChange(toHex(next));
  };
  const area = useDrag((x, y) => set({ ...hsv, s: x, v: 1 - y }));
  const hue = useDrag((x) => set({ ...hsv, h: Math.min(359.9, x * 360) }));
  const ours = [...new Set(swatches.filter(hexOk).map(full))];
  const swatch = (c: string) => (
    <button
      key={c}
      type="button"
      onClick={() => onChange(c)}
      aria-label={c}
      aria-pressed={full(value || "#0000") === c}
      className="size-7 rounded-md shadow-[inset_0_0_0_1px_light-dark(#080b101f,#ffffff26)] transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-violet active:scale-95 aria-pressed:ring-2 aria-pressed:ring-foreground aria-pressed:ring-offset-2 aria-pressed:ring-offset-popover"
      style={{ background: c }}
    />
  );
  return (
    <div className="grid w-full gap-3 md:w-64">
      <div
        {...area}
        role="slider"
        aria-label={t({ id: "builder.colour_area", message: "Saturation and brightness" })}
        aria-valuenow={Math.round(hsv.s * 100)}
        tabIndex={0}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.02;
          const by: Record<string, Partial<Hsv>> = {
            ArrowRight: { s: Math.min(1, hsv.s + step) },
            ArrowLeft: { s: Math.max(0, hsv.s - step) },
            ArrowUp: { v: Math.min(1, hsv.v + step) },
            ArrowDown: { v: Math.max(0, hsv.v - step) },
          };
          if (by[e.key]) (e.preventDefault(), set({ ...hsv, ...by[e.key] }));
        }}
        className="relative h-36 cursor-crosshair touch-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv.h} 100% 50%))` }}
      >
        <span className="pointer-events-none absolute size-4 -translate-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_#0006]" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }} />
      </div>
      <div
        {...hue}
        role="slider"
        aria-label={t({ id: "builder.colour_hue", message: "Hue" })}
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        tabIndex={0}
        onKeyDown={(e) => {
          const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (by) (e.preventDefault(), set({ ...hsv, h: (hsv.h + by * (e.shiftKey ? 15 : 3) + 360) % 360 }));
        }}
        className="relative h-3 cursor-ew-resize touch-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ background: "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)" }}
      >
        <span className="pointer-events-none absolute top-1/2 size-4 -translate-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_#0006]" style={{ left: `${(hsv.h / 360) * 100}%`, background: `hsl(${hsv.h} 100% 50%)` }} />
      </div>
      <Input
        value={code}
        onChange={(e) => {
          setCode(e.target.value);
          const v = e.target.value.trim().startsWith("#") ? e.target.value.trim() : `#${e.target.value.trim()}`;
          if (hexOk(v)) onChange(full(v));
        }}
        aria-label={t({ id: "builder.colour_code", message: "Colour code" })}
        spellCheck={false}
        className="h-9 font-mono text-xs uppercase"
      />
      {ours.length > 0 && (
        <div className="grid gap-1.5">
          <p className="text-xs text-muted-foreground">{t({ id: "builder.colours_in_email", message: "In this email" })}</p>
          <div className="flex flex-wrap gap-1.5">{ours.map(swatch)}</div>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {allowNone && (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label={t({ id: "builder.colour_none", message: "None" })}
            aria-pressed={!value}
            className="grid size-7 place-items-center rounded-md text-muted-foreground shadow-[inset_0_0_0_1px_light-dark(#080b101f,#ffffff26)] transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-violet active:scale-95 aria-pressed:ring-2 aria-pressed:ring-foreground aria-pressed:ring-offset-2 aria-pressed:ring-offset-popover [&_svg]:size-4"
          >
            <Ban />
          </button>
        )}
        {PRESETS.map(swatch)}
      </div>
    </div>
  );
}

/** A colour: its swatch and code, opening the picker next to it (a sheet on a phone). Empty is "none" when allowed. */
export function ColourField({ label, value, onChange, swatches = [], allowNone, noneLabel }: { label: string; value: string; onChange: (v: string) => void; swatches?: string[]; allowNone?: boolean; noneLabel?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <InlineField label={label}>
      <PopoverSheet
        open={open}
        onOpenChange={setOpen}
        label={label}
        align="end"
        className="w-auto"
        anchor={
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-haspopup="dialog"
            aria-label={`${label}: ${value || noneLabel || t({ id: "builder.colour_none", message: "None" })}`}
            className="flex h-8 items-center gap-2 rounded-md bg-foreground/[0.06] pr-2.5 pl-1 text-xs transition-colors hover:bg-foreground/[0.1] focus-visible:outline-2 focus-visible:outline-violet active:bg-foreground/[0.14] aria-expanded:bg-foreground/[0.12]"
          >
            <span
              className="grid size-6 place-items-center rounded-[5px] text-muted-foreground shadow-[inset_0_0_0_1px_light-dark(#080b101f,#ffffff26)] [&_svg]:size-3.5"
              style={{ background: value || undefined }}
            >
              {!value && <Ban />}
            </span>
            <span className={cn("min-w-[7ch] text-left", value ? "font-mono uppercase" : "text-muted-foreground")}>{value || noneLabel || t({ id: "builder.colour_none", message: "None" })}</span>
          </button>
        }
      >
        <div className="p-3">
          <ColourPicker value={value} onChange={onChange} swatches={swatches} allowNone={allowNone} />
        </div>
      </PopoverSheet>
    </InlineField>
  );
}

/* ---------- Columns ---------- */

const READY: Layout[] = ["1", "1-1", "1-2", "2-1", "1-1-1", "1-1-1-1"];

/** The ready layouts as small drawings, and under them the columns' widths, dragged at their edges or set by keys. */
export function LayoutField({ split, onChange }: { split: number[]; onChange: (layout: Layout, split: number[]) => void }) {
  const ready = readyLayout(split);
  const layoutOf = (n: number): Layout => (["1", "1-1", "1-1-1", "1-1-1-1"] as const)[n - 1];
  return (
    <div className="grid gap-3">
      <div role="radiogroup" aria-label={t({ id: "builder.layout", message: "Columns" })} className="grid grid-cols-3 gap-2">
        {READY.map((l) => {
          const on = ready === l;
          return (
            <motion.button
              key={l}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={layoutSplit(l).map((s) => `${s}%`).join(" · ")}
              onClick={() => onChange(l, layoutSplit(l))}
              whileTap={{ scale: 0.95 }}
              className={cn(
                "flex h-11 gap-1 rounded-lg p-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-violet",
                on ? "bg-foreground/[0.12] ring-2 ring-foreground" : "bg-foreground/[0.05] hover:bg-foreground/[0.09]",
              )}
            >
              {layoutSplit(l).map((s, i) => (
                <span key={i} className={cn("rounded-[3px] transition-colors", on ? "bg-foreground/70" : "bg-foreground/25")} style={{ flex: s }} />
              ))}
            </motion.button>
          );
        })}
      </div>
      {split.length > 1 && <ColumnSplitter split={split} onChange={(s) => onChange(readyLayout(s) ?? layoutOf(s.length), s)} />}
    </div>
  );
}

const MIN_SHARE = 10;

/** The columns side by side with their widths; each edge between two is dragged (snapping to 5 %) or moved with arrows. */
export function ColumnSplitter({ split, onChange }: { split: number[]; onChange: (split: number[]) => void }) {
  const bar = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  // Moves the edge after column i to a share of the bar, keeping both its columns at least MIN_SHARE.
  const moveEdge = (i: number, at: number) => {
    const before = split.slice(0, i).reduce((a, b) => a + b, 0);
    const pair = split[i] + split[i + 1];
    const left = Math.min(pair - MIN_SHARE, Math.max(MIN_SHARE, Math.round((at - before) / 5) * 5));
    if (left === split[i]) return;
    const next = [...split];
    next[i] = left;
    next[i + 1] = pair - left;
    onChange(next);
  };
  const at = (e: React.PointerEvent) => {
    const r = bar.current!.getBoundingClientRect();
    return ((e.clientX - r.left) / r.width) * 100;
  };
  let offset = 0;
  return (
    <div className="grid gap-1.5">
      <p className="text-xs text-muted-foreground">{t({ id: "builder.widths", message: "Widths: drag an edge" })}</p>
      <div ref={bar} className="relative flex h-10 touch-none gap-1 select-none">
        {split.map((s, i) => (
          <motion.span key={i} layout transition={{ type: "spring", duration: 0.28, bounce: 0 }} style={{ flex: s }} className="grid place-items-center rounded-md bg-foreground/[0.08] text-xs tabular-nums">
            {s}%
          </motion.span>
        ))}
        {split.slice(0, -1).map((s, i) => {
          offset += s;
          const left = offset;
          return (
            <span
              key={i}
              role="slider"
              tabIndex={0}
              aria-label={t({ id: "builder.edge", message: `Edge between columns ${i + 1} and ${i + 2}` })}
              aria-valuemin={MIN_SHARE}
              aria-valuemax={split[i] + split[i + 1] - MIN_SHARE}
              aria-valuenow={split[i]}
              aria-valuetext={`${split[i]}% · ${split[i + 1]}%`}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragging(i);
              }}
              onPointerMove={(e) => dragging === i && moveEdge(i, at(e))}
              onPointerUp={() => setDragging(null)}
              onKeyDown={(e) => {
                const by = e.key === "ArrowRight" ? 5 : e.key === "ArrowLeft" ? -5 : 0;
                if (by) (e.preventDefault(), moveEdge(i, split.slice(0, i).reduce((a, b) => a + b, 0) + split[i] + by));
              }}
              style={{ left: `${left}%` }}
              className="group absolute inset-y-0 z-10 grid w-5 -translate-x-1/2 cursor-col-resize place-items-center outline-none"
            >
              <span
                className={cn(
                  "h-6 w-1.5 rounded-full bg-foreground/40 transition-[background-color,height] group-hover:h-8 group-hover:bg-foreground group-focus-visible:h-8 group-focus-visible:bg-violet",
                  dragging === i && "h-8 bg-foreground",
                )}
              />
            </span>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Image ---------- */

const RATIO: Record<Shape, number | null> = { original: null, "1:1": 1, "4:3": 4 / 3, "3:2": 3 / 2, "16:9": 16 / 9, "2:1": 2 };

/**
 * The image as it'll be cropped: its shape, and with Cover where it's centred (tapped or dragged on the picture, or moved
 * with arrows). Replace picks a file; the crop is made in the browser when it's uploaded (answer 14).
 */
export function ImageField({
  src,
  fit,
  shape,
  focus,
  onFocus,
  onReplace,
  busy = false,
  external = false,
  onRemove,
}: {
  /** An address the browser can show. Empty: no image yet. */
  src: string;
  fit: "contain" | "cover";
  shape: Shape;
  focus: { x: number; y: number };
  onFocus: (focus: { x: number; y: number }) => void;
  onReplace: (file: File) => void;
  /** Uploading: a spinner over it, and Replace waits. */
  busy?: boolean;
  /** An image from another site (written before uploads): it can't be cropped here. */
  external?: boolean;
  /** Where an image is optional (a photo, a background): takes it away. */
  onRemove?: () => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const cover = fit === "cover" && shape !== "original";
  const drag = useDrag((x, y) => cover && onFocus({ x: Math.round(x * 100), y: Math.round(y * 100) }));
  const ratio = cover ? RATIO[shape] : null;
  return (
    <div className="grid gap-2">
      <motion.div
        layout
        transition={{ type: "spring", duration: 0.32, bounce: 0 }}
        {...(cover ? drag : {})}
        role={cover ? "slider" : undefined}
        tabIndex={cover ? 0 : undefined}
        aria-label={cover ? t({ id: "builder.focus", message: "Centre of the crop" }) : undefined}
        aria-valuetext={cover ? `${focus.x}% · ${focus.y}%` : undefined}
        onKeyDown={(e) => {
          if (!cover) return;
          const step = e.shiftKey ? 10 : 2;
          const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
          const d = by[e.key];
          if (d) (e.preventDefault(), onFocus({ x: Math.min(100, Math.max(0, focus.x + d[0])), y: Math.min(100, Math.max(0, focus.y + d[1])) }));
        }}
        style={{ aspectRatio: ratio ?? undefined }}
        className={cn(
          "relative grid min-h-24 place-items-center overflow-hidden rounded-lg bg-[repeating-conic-gradient(light-dark(#0000000d,#ffffff0d)_0_25%,transparent_0_50%)] bg-[length:16px_16px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
          cover && "cursor-crosshair touch-none",
        )}
      >
        {src ? (
          <img src={src} alt="" draggable={false} className={cn("pointer-events-none", ratio ? "absolute inset-0 size-full object-cover" : "max-h-48 w-full object-contain")} style={ratio ? { objectPosition: `${focus.x}% ${focus.y}%` } : undefined} />
        ) : (
          <span className="grid justify-items-center gap-1 p-4 text-sm text-muted-foreground [&_svg]:size-5">
            <ImageUp />
            {t({ id: "builder.image_none", message: "No image yet" })}
          </span>
        )}
        {cover && src && (
          <motion.span
            className="pointer-events-none absolute size-6 -translate-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_#0006,0_2px_8px_#0006]"
            animate={{ left: `${focus.x}%`, top: `${focus.y}%` }}
            transition={{ type: "spring", duration: 0.28, bounce: 0.1 }}
          />
        )}
        <AnimatePresence>
          {busy && (
            <motion.span
              key="busy"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.12 } }}
              transition={{ duration: 0.2 }}
              role="status"
              aria-label={t({ id: "builder.image_uploading", message: "Uploading the image…" })}
              className="absolute inset-0 grid place-items-center bg-background/60 backdrop-blur-[2px]"
            >
              <LoaderCircle className="size-5 animate-spin text-foreground" />
            </motion.span>
          )}
        </AnimatePresence>
      </motion.div>
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onReplace(f);
          e.target.value = "";
        }}
      />
      <div className="flex gap-1.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => file.current?.click()}
          className="flex h-9 flex-1 items-center justify-center gap-2 rounded-md bg-foreground/[0.06] text-sm font-medium transition-colors hover:bg-foreground/[0.1] focus-visible:outline-2 focus-visible:outline-violet active:bg-foreground/[0.14] disabled:opacity-50 [&_svg]:size-4"
        >
          <ImageUp />
          {src ? t({ id: "builder.image_replace", message: "Replace image" }) : t({ id: "builder.image_upload", message: "Upload an image" })}
        </button>
        {onRemove && src && (
          <IconButton danger label={t({ id: "builder.image_remove", message: "Remove the image" })} onClick={onRemove} disabled={busy}>
            <X />
          </IconButton>
        )}
      </div>
      {cover && external && <Note warn>{t({ id: "builder.crop_external", message: "This image is on another site, so it's sent whole. Upload it here to crop it." })}</Note>}
      {cover && src && !external && <p className="text-xs text-muted-foreground">{t({ id: "builder.focus_note", message: "Tap or drag the picture to choose what stays in the crop." })}</p>}
    </div>
  );
}

export { Note };

/* ---------- Longer text, lists and tables ---------- */

export function TextAreaField({ label, value, onChange, placeholder, rows = 3, warn }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; rows?: number; warn?: string }) {
  const id = useId();
  return (
    <StackedField label={label} htmlFor={id} note={warn ? <Note key="warn" warn>{warn}</Note> : null}>
      <Textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} rows={rows} className="min-h-0 resize-y py-2 text-sm" aria-invalid={warn ? true : undefined} />
    </StackedField>
  );
}

const listMotion = { initial: { opacity: 0, height: 0 }, animate: { opacity: 1, height: "auto" }, exit: { opacity: 0, height: 0, transition: { duration: 0.15 } }, transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] } } as const;

/**
 * A list of things edited in place (a menu's links, social icons): each row its own fields, moved up or down, removed,
 * and one added at the end. `fixed`: the rows stay as they are (another language changes only their words).
 */
export function ListField<T>({
  label,
  items,
  onChange,
  make,
  row,
  addLabel,
  max = 12,
  fixed = false,
}: {
  label: string;
  items: T[];
  onChange: (items: T[]) => void;
  make: () => T;
  row: (item: T, set: (patch: Partial<T>) => void, index: number) => ReactNode;
  addLabel: string;
  max?: number;
  fixed?: boolean;
}) {
  const reduce = useReducedMotion();
  // Keys that stay with their row while rows move, are added and removed.
  const keys = useRef<number[]>([]);
  const next = useRef(0);
  while (keys.current.length < items.length) keys.current.push(next.current++);
  keys.current.length = items.length;
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= items.length) return;
    const a = [...items];
    [a[i], a[j]] = [a[j], a[i]];
    const k = keys.current;
    [k[i], k[j]] = [k[j], k[i]];
    onChange(a);
  };
  return (
    <div className="grid gap-2">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <ul className="grid">
        <AnimatePresence initial={false}>
          {items.map((it, i) => (
            <motion.li key={keys.current[i]} layout={!reduce} {...(reduce ? {} : listMotion)} className="overflow-hidden">
              <div className="mb-2 grid gap-2 rounded-lg bg-muted/50 p-2">
                {row(it, (patch) => onChange(items.map((x, j) => (j === i ? { ...x, ...patch } : x))), i)}
                {!fixed && (
                  <div className="flex justify-end gap-0.5">
                    <IconButton size="sm" label={t({ id: "builder.move_up", message: "Move up" })} onClick={() => move(i, -1)} disabled={i === 0} className="disabled:opacity-35">
                      <ArrowUp />
                    </IconButton>
                    <IconButton size="sm" label={t({ id: "builder.move_down", message: "Move down" })} onClick={() => move(i, 1)} disabled={i === items.length - 1} className="disabled:opacity-35">
                      <ArrowDown />
                    </IconButton>
                    <IconButton
                      size="sm"
                      danger
                      label={t({ id: "builder.remove", message: "Remove" })}
                      onClick={() => {
                        keys.current.splice(i, 1);
                        onChange(items.filter((_, j) => j !== i));
                      }}
                    >
                      <X />
                    </IconButton>
                  </div>
                )}
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      {!fixed && items.length < max && (
        <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => onChange([...items, make()])}>
          <Plus /> {addLabel}
        </Button>
      )}
    </div>
  );
}

/** A table's cells, typed in a grid; rows and columns added or removed at the end. `fixed`: only the words change. */
export function TableField({ cells, onChange, header, fixed = false }: { cells: string[][]; onChange: (cells: string[][]) => void; header: boolean; fixed?: boolean }) {
  const cols = Math.max(1, ...cells.map((r) => r.length));
  const set = (i: number, j: number, v: string) => onChange(cells.map((r, a) => (a === i ? r.map((c, b) => (b === j ? v : c)) : r)));
  return (
    <div className="grid gap-2">
      <div className="scrollbar-thin -mx-1 overflow-x-auto px-1 pb-1">
        <table className="w-full table-fixed border-separate border-spacing-1" style={{ minWidth: cols * 84 }}>
          <tbody>
            {cells.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j}>
                    <Input
                      value={c}
                      onChange={(e) => set(i, j, e.target.value)}
                      aria-label={t({ id: "builder.cell", message: `Row ${i + 1}, column ${j + 1}` })}
                      className={cn("h-8 w-full px-2 text-xs", header && i === 0 && "font-semibold")}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!fixed && (
        <div className="flex flex-wrap gap-1.5">
          <Button type="button" variant="outline" size="sm" disabled={cells.length >= 30} onClick={() => onChange([...cells, Array(cols).fill("")])}>
            <Plus /> {t({ id: "builder.add_row", message: "Row" })}
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={cols >= 6} onClick={() => onChange(cells.map((r) => [...r, ""]))}>
            <Plus /> {t({ id: "builder.add_column", message: "Column" })}
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={cells.length <= 1} onClick={() => onChange(cells.slice(0, -1))} className="hover:text-destructive">
            <Minus /> {t({ id: "builder.remove_row", message: "Last row" })}
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={cols <= 1} onClick={() => onChange(cells.map((r) => r.slice(0, -1)))} className="hover:text-destructive">
            <Minus /> {t({ id: "builder.remove_column", message: "Last column" })}
          </Button>
        </div>
      )}
    </div>
  );
}

/** A date and time, as the wall time where something happens (`YYYY-MM-DDTHH:mm`). */
export function DateTimeField({ label, value, onChange, warn }: { label: string; value: string; onChange: (v: string) => void; warn?: string }) {
  const id = useId();
  return (
    <StackedField label={label} htmlFor={id} note={warn ? <Note key="warn" warn>{warn}</Note> : null}>
      <Input id={id} type="datetime-local" value={value} onChange={(e) => onChange(e.target.value)} className="h-9 [color-scheme:light_dark]" aria-invalid={warn ? true : undefined} />
    </StackedField>
  );
}

/** Every time zone the browser knows, by its IANA name; this browser's own first. */
const zones = () => {
  const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [own, "UTC"];
  return [own, ...all.filter((z) => z !== own)];
};

export function TimeZoneField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  const [list] = useState(zones);
  const options = list.includes(value) ? list : [value, ...list];
  return (
    <StackedField label={label} htmlFor={id}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="h-9 w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-h-72">
          {options.map((z) => (
            <SelectItem key={z} value={z}>
              {z.replace(/_/g, " ")}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </StackedField>
  );
}
