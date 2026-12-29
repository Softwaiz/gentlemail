"use client";

import { Mail, TriangleAlert } from "lucide-react";
import { motion } from "motion/react";
import type { ReactNode } from "react";
import type { DocumentStyle } from "@/lib/campaigns/document";
import type { EmailChecks } from "@/lib/campaigns/document/checks";
import { THEMES, type Theme } from "@/lib/campaigns/document/themes";
import { plural, t } from "@lingui/core/macro";
import { ChoiceField, ColourField, NumberField, ToggleField } from "../fields";
import { SettingsGroup, SettingsHeader } from "./group";

/* With nothing selected: the whole email's look, its themes, and what inboxes would do with it. Drawn from props. */

function themeName(id: string): string {
  switch (id) {
    case "paper":
      return t({ id: "builder.theme.paper", message: "Paper" });
    case "journal":
      return t({ id: "builder.theme.journal", message: "Journal" });
    case "mint":
      return t({ id: "builder.theme.mint", message: "Mint" });
    case "citrus":
      return t({ id: "builder.theme.citrus", message: "Citrus" });
    case "minimal":
      return t({ id: "builder.theme.minimal", message: "Minimal" });
    case "night":
      return t({ id: "builder.theme.night", message: "Night" });
    default:
      return id;
  }
}

/** A theme as a small email: its page, its email, a heading, a line of text, a link and a button. */
function ThemeSample({ theme }: { theme: Theme }) {
  const s = theme.style;
  return (
    <span aria-hidden className="block rounded-md p-2" style={{ background: s.background }}>
      <span className="grid gap-1 rounded-sm px-2 py-2" style={{ background: s.content, fontFamily: s.font === "serif" ? "Georgia, serif" : "Arial, sans-serif" }}>
        <span className="block h-1.5 w-3/5 rounded-full" style={{ background: s.text }} />
        <span className="block h-1 w-full rounded-full opacity-40" style={{ background: s.text }} />
        <span className="block h-1 w-2/5 rounded-full" style={{ background: s.link }} />
        <span
          className="mt-1 block h-3 w-10"
          style={theme.button === "outline" ? { border: `1.5px solid ${theme.accent}`, borderRadius: Math.min(theme.radius, 6) } : { background: theme.accent, borderRadius: Math.min(theme.radius, 6) }}
        />
      </span>
    </span>
  );
}

/** Ready-made looks: one click dresses the whole email, words and images untouched. Undo takes it back. */
export function ThemePicker({ current, onPick }: { current: string | null; onPick: (id: string) => void }) {
  return (
    <div role="group" aria-label={t({ id: "builder.themes", message: "Themes" })} className="grid grid-cols-3 gap-2">
      {THEMES.map((theme) => {
        const on = theme.id === current;
        return (
          <motion.button
            key={theme.id}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(theme.id)}
            whileTap={{ scale: 0.96 }}
            transition={{ type: "spring", duration: 0.28, bounce: 0.1 }}
            className="relative grid gap-1.5 rounded-lg p-1.5 text-left text-xs text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:text-foreground"
          >
            {on && <motion.span layoutId="theme-picked" className="absolute inset-0 rounded-lg ring-2 ring-primary" transition={{ type: "spring", duration: 0.32, bounce: 0.12 }} />}
            <ThemeSample theme={theme} />
            <span className="relative px-0.5 font-medium">{themeName(theme.id)}</span>
          </motion.button>
        );
      })}
    </div>
  );
}

/** Before sending: what inboxes would do with it. Nothing here stops a send. */
export function EmailChecksNote({ checks, onAlt }: { checks: EmailChecks; onAlt: () => void }) {
  const kb = Math.round(checks.bytes / 1024);
  const missing = checks.missingAlt.length;
  if (!checks.clipped && !missing) return null;
  return (
    <SettingsGroup title={t({ id: "builder.checks", message: "Before sending" })}>
      <div className="grid gap-2 text-xs">
        {checks.clipped && (
          <p className="flex gap-1.5 rounded-lg bg-amber-500/10 px-3 py-2 text-amber-700 dark:text-amber-300">
            <TriangleAlert className="mt-px size-3.5 shrink-0" />
            {t({ id: "builder.check_clipped", message: `This email is ${kb} KB: Gmail cuts emails above 102 KB, hiding the rest and its unsubscribe link. Shorten it or split it.` })}
          </p>
        )}
        {missing > 0 && (
          <button
            type="button"
            onClick={onAlt}
            className="flex gap-1.5 rounded-lg bg-amber-500/10 px-3 py-2 text-left text-amber-700 outline-none transition-colors hover:bg-amber-500/20 focus-visible:ring-2 focus-visible:ring-ring active:bg-amber-500/25 dark:text-amber-300"
          >
            <TriangleAlert className="mt-px size-3.5 shrink-0" />
            {t({ id: "builder.check_alt", message: plural(missing, { one: "# picture has no alt text: people who can't see it, and inboxes that hide images, get nothing. Add it.", other: "# pictures have no alt text: people who can't see them, and inboxes that hide images, get nothing. Add it." }) })}
          </button>
        )}
      </div>
    </SettingsGroup>
  );
}

/** With nothing selected: the whole email's look. */
export function EmailSettings({
  style,
  onChange,
  swatches,
  theme,
  onTheme,
  checks,
}: {
  style: DocumentStyle;
  onChange: (style: DocumentStyle) => void;
  swatches: string[];
  theme?: string | null;
  onTheme?: (id: string) => void;
  /** What inboxes would do with it, above the rest. */
  checks?: ReactNode;
}) {
  const set = <K extends keyof DocumentStyle>(k: K, v: DocumentStyle[K]) => onChange({ ...style, [k]: v });
  return (
    <>
      <SettingsHeader icon={<Mail />} title={t({ id: "builder.whole_email", message: "The whole email" })} />
      {checks}
      {onTheme && (
        <SettingsGroup title={t({ id: "builder.themes", message: "Themes" })}>
          <ThemePicker current={theme ?? null} onPick={onTheme} />
          <p className="text-xs text-muted-foreground">
            {t({ id: "builder.themes_hint", message: "Changes the colours, font and buttons of the whole email. Words and images stay; undo takes it back." })}
          </p>
        </SettingsGroup>
      )}
      <SettingsGroup title={t({ id: "builder.colours", message: "Colours" })}>
        <ColourField label={t({ id: "builder.page_colour", message: "Page" })} value={style.background} onChange={(v) => set("background", v)} swatches={swatches} />
        <ColourField label={t({ id: "builder.email_colour", message: "Email" })} value={style.content} onChange={(v) => set("content", v)} swatches={swatches} />
        <ColourField label={t({ id: "builder.text_colour", message: "Text" })} value={style.text} onChange={(v) => set("text", v)} swatches={swatches} />
        <ColourField label={t({ id: "builder.link_colour", message: "Links" })} value={style.link} onChange={(v) => set("link", v)} swatches={swatches} />
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.type", message: "Type" })}>
        <ChoiceField
          label={t({ id: "builder.font", message: "Font" })}
          value={style.font}
          onChange={(v) => set("font", v)}
          options={[
            { value: "sans", label: t({ id: "builder.font_sans", message: "Sans" }) },
            { value: "serif", label: t({ id: "builder.font_serif", message: "Serif" }) },
          ]}
        />
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.size", message: "Size" })}>
        <NumberField label={t({ id: "builder.width", message: "Width" })} value={style.width} onChange={(v) => set("width", v)} min={480} max={720} step={10} />
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.extras", message: "Extras" })}>
        <ToggleField
          label={t({ id: "builder.view_online", message: "View in browser" })}
          checked={style.viewOnline}
          onChange={(v) => set("viewOnline", v)}
          note={t({ id: "builder.view_online_hint", message: "A small link above the email to each person's own copy on the web, for inboxes that show it badly." })}
        />
      </SettingsGroup>
    </>
  );
}
