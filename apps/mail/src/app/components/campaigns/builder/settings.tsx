"use client";

import { AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, ArrowDown, ArrowUp, Copy, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { ReactNode } from "react";
import { IconButton } from "@/app/components/ui/icon-button";
import type { Layout } from "@/lib/campaigns/document";
import { t } from "@lingui/core/macro";
import { AlignField, AroundField, ChoiceField, ColourField, ImageField, LayoutField, LinkField, NumberField, TextField, ToggleField } from "./fields";
import type { ButtonSettings, DividerSettings, HeadingSettings, ImageSettings, RowSettings, SpacerSettings, TextSettings } from "./model";
import { BLOCK_ICONS, type BlockKind, SettingsGroup, SettingsHeader, blockName } from "./panels";

/*
 * The right column with a block selected (PRD 36): its actions, then its settings grouped as the app's settings are.
 * Each block's settings draw what they're given and say what changed; the builder applies it.
 */

export type BlockActions = { canUp: boolean; canDown: boolean; onUp: () => void; onDown: () => void; onDuplicate: () => void; onRemove: () => void };

type Common = {
  /** The colours already in the email, offered first in every colour picker. */
  swatches: string[];
};

const appear = { duration: 0.2, ease: [0.22, 1, 0.36, 1] } as const;

/** Shows its settings only when `on`, growing in and out instead of jumping. */
function When({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {on && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0, transition: { duration: 0.14 } }}
          transition={appear}
          className="-mx-1 overflow-hidden px-1"
        >
          <div className="grid gap-3 pt-0.5">{children}</div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Move up, Move down, Duplicate and Delete: in the panel's header, and in the menu on the canvas (`compact`). */
export function ActionButtons({ a, compact }: { a: BlockActions; compact?: boolean }) {
  return (
    <div className={compact ? "flex items-center gap-0.5" : "flex items-center gap-1 px-3 pb-2"}>
      <IconButton size="sm" label={t({ id: "builder.move_up", message: "Move up" })} onClick={a.onUp} disabled={!a.canUp} className="disabled:pointer-events-none disabled:opacity-35">
        <ArrowUp />
      </IconButton>
      <IconButton size="sm" label={t({ id: "builder.move_down", message: "Move down" })} onClick={a.onDown} disabled={!a.canDown} className="disabled:pointer-events-none disabled:opacity-35">
        <ArrowDown />
      </IconButton>
      <IconButton size="sm" label={t({ id: "builder.duplicate", message: "Duplicate" })} onClick={a.onDuplicate}>
        <Copy />
      </IconButton>
      {compact ? <span className="mx-0.5 h-4 w-px bg-border" /> : <span className="flex-1" />}
      <IconButton size="sm" label={t({ id: "builder.delete", message: "Delete" })} onClick={a.onRemove} className="hover:bg-destructive/10 hover:text-destructive focus-visible:text-destructive active:bg-destructive/20">
        <Trash2 />
      </IconButton>
    </div>
  );
}

const around = (s: { above: number; below: number }, on: (p: object) => void) => (
  <SettingsGroup title={t({ id: "builder.space_around", message: "Space around" })}>
    <AroundField above={s.above} below={s.below} onChange={on} />
  </SettingsGroup>
);

const textColour = (swatches: string[], value: string, on: (v: string) => void) => (
  <ColourField label={t({ id: "builder.colour", message: "Colour" })} value={value} onChange={on} swatches={swatches} allowNone noneLabel={t({ id: "builder.colour_email", message: "The email's" })} />
);

export function HeadingFields({ s, on, swatches }: Common & { s: HeadingSettings; on: (p: Partial<HeadingSettings>) => void }) {
  // The renderer's own sizes for each level (text.ts).
  const auto = { 1: 28, 2: 22, 3: 18 }[s.level];
  return (
    <>
      <SettingsGroup title={t({ id: "builder.type", message: "Type" })}>
        <ChoiceField
          label={t({ id: "builder.level", message: "Level" })}
          value={String(s.level) as "1" | "2" | "3"}
          onChange={(v) => on({ level: Number(v) as 1 | 2 | 3, size: 0 })}
          options={[
            { value: "1", label: t({ id: "builder.level_1", message: "Title" }) },
            { value: "2", label: t({ id: "builder.level_2", message: "Heading" }) },
            { value: "3", label: t({ id: "builder.level_3", message: "Small" }) },
          ]}
        />
        <NumberField label={t({ id: "builder.text_size", message: "Size" })} value={s.size || auto} onChange={(size) => on({ size })} min={14} max={56} />
        {textColour(swatches, s.color, (color) => on({ color }))}
        <AlignField value={s.align} onChange={(align) => on({ align })} />
      </SettingsGroup>
      {around(s, on)}
    </>
  );
}

export function TextFields({ s, on, swatches }: Common & { s: TextSettings; on: (p: Partial<TextSettings>) => void }) {
  return (
    <>
      <SettingsGroup title={t({ id: "builder.type", message: "Type" })}>
        <p className="text-xs text-muted-foreground">{t({ id: "builder.text_note", message: "Type in the email to change the words and their marks." })}</p>
        <NumberField label={t({ id: "builder.text_size", message: "Size" })} value={s.size || 16} onChange={(size) => on({ size })} min={12} max={24} />
        {textColour(swatches, s.color, (color) => on({ color }))}
        <AlignField value={s.align} onChange={(align) => on({ align })} />
      </SettingsGroup>
      {around(s, on)}
    </>
  );
}

export function ImageFields({
  s,
  on,
  swatches,
  preview,
  onReplace,
  busy,
}: Common & { s: ImageSettings; on: (p: Partial<ImageSettings>) => void; preview: string; onReplace: (f: File) => void; busy?: boolean }) {
  return (
    <>
      <SettingsGroup title={t({ id: "builder.image", message: "Image" })}>
        <ImageField src={preview} fit={s.fit} shape={s.shape} focus={s.focus} onFocus={(focus) => on({ focus })} onReplace={onReplace} busy={busy} external={/^https?:\/\//i.test(s.original || s.src)} />
        <ChoiceField
          label={t({ id: "builder.fit", message: "Fit" })}
          value={s.fit}
          onChange={(fit) => on({ fit, shape: fit === "cover" && s.shape === "original" ? "1:1" : s.shape })}
          options={[
            { value: "contain", label: t({ id: "builder.fit_contain", message: "Whole" }) },
            { value: "cover", label: t({ id: "builder.fit_cover", message: "Cropped" }) },
          ]}
        />
        <When on={s.fit === "cover"}>
          <ChoiceField
            stacked
            label={t({ id: "builder.shape", message: "Shape" })}
            value={s.shape === "original" ? "1:1" : s.shape}
            onChange={(shape) => on({ shape })}
            options={(["1:1", "4:3", "3:2", "16:9", "2:1"] as const).map((v) => ({ value: v, label: v }))}
          />
        </When>
        <When on={s.fit === "contain"}>
          <ColourField label={t({ id: "builder.background", message: "Background" })} value={s.background} onChange={(background) => on({ background })} swatches={swatches} allowNone />
          <NumberField label={t({ id: "builder.padding", message: "Padding" })} value={s.padding} onChange={(padding) => on({ padding })} min={0} max={48} />
        </When>
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.words", message: "Words and link" })}>
        <TextField
          label={t({ id: "builder.alt", message: "Alt text" })}
          value={s.alt}
          onChange={(alt) => on({ alt })}
          placeholder={t({ id: "builder.alt_placeholder", message: "What the image shows" })}
          warn={s.alt.trim() ? undefined : t({ id: "builder.alt_empty", message: "Describe it for people who can't see images, and for inboxes that hide them." })}
        />
        <LinkField label={t({ id: "builder.link", message: "Link" })} value={s.href} onChange={(href) => on({ href })} />
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.size", message: "Size" })}>
        <NumberField label={t({ id: "builder.width", message: "Width" })} value={s.width} onChange={(width) => on({ width })} min={10} max={100} unit="%" />
        <AlignField value={s.align} onChange={(align) => on({ align })} />
        <NumberField label={t({ id: "builder.corners", message: "Corners" })} value={s.radius} onChange={(radius) => on({ radius })} min={0} max={48} />
      </SettingsGroup>
      {around(s, on)}
    </>
  );
}

export function ButtonFields({ s, on, swatches }: Common & { s: ButtonSettings; on: (p: Partial<ButtonSettings>) => void }) {
  const outline = s.style === "outline";
  return (
    <>
      <SettingsGroup title={t({ id: "builder.words", message: "Words and link" })}>
        <TextField label={t({ id: "builder.label", message: "Label" })} value={s.label} onChange={(label) => on({ label })} warn={s.label.trim() ? undefined : t({ id: "builder.label_empty", message: "Without a label, the button isn't sent." })} />
        <LinkField label={t({ id: "builder.link", message: "Link" })} value={s.href} onChange={(href) => on({ href })} required />
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.look", message: "Look" })}>
        <ChoiceField
          label={t({ id: "builder.button_style", message: "Style" })}
          value={s.style}
          onChange={(style) => on({ style })}
          options={[
            { value: "filled", label: t({ id: "builder.style_filled", message: "Filled" }) },
            { value: "outline", label: t({ id: "builder.style_outline", message: "Outline" }) },
          ]}
        />
        <ColourField label={outline ? t({ id: "builder.border_colour", message: "Border" }) : t({ id: "builder.background", message: "Background" })} value={s.background} onChange={(background) => on({ background })} swatches={swatches} />
        <ColourField label={t({ id: "builder.text_colour", message: "Text" })} value={s.color} onChange={(color) => on({ color })} swatches={swatches} />
        <When on={outline}>
          <NumberField label={t({ id: "builder.border_width", message: "Border width" })} value={s.borderWidth} onChange={(borderWidth) => on({ borderWidth })} min={1} max={6} />
        </When>
        <NumberField label={t({ id: "builder.corners", message: "Corners" })} value={s.radius} onChange={(radius) => on({ radius })} min={0} max={48} />
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.size", message: "Size" })}>
        <ChoiceField
          label={t({ id: "builder.button_size", message: "Size" })}
          value={s.size}
          onChange={(size) => on({ size })}
          options={[
            { value: "sm", label: t({ id: "builder.size_s", message: "S" }) },
            { value: "md", label: t({ id: "builder.size_m", message: "M" }) },
            { value: "lg", label: t({ id: "builder.size_l", message: "L" }) },
          ]}
        />
        <ChoiceField
          label={t({ id: "builder.width", message: "Width" })}
          value={s.width}
          onChange={(width) => on({ width, full: width === "full" })}
          options={[
            { value: "fit", label: t({ id: "builder.width_fit", message: "Fit" }) },
            { value: "full", label: t({ id: "builder.width_full", message: "Full" }) },
            { value: "fixed", label: t({ id: "builder.width_fixed", message: "Fixed" }) },
          ]}
        />
        <When on={s.width === "fixed"}>
          <NumberField label={t({ id: "builder.fixed_width", message: "Fixed width" })} value={s.fixed} onChange={(fixed) => on({ fixed })} min={80} max={560} step={10} />
        </When>
        <When on={s.width !== "full"}>
          <AlignField value={s.align} onChange={(align) => on({ align })} />
        </When>
      </SettingsGroup>
      {around(s, on)}
    </>
  );
}

export function DividerFields({ s, on, swatches }: Common & { s: DividerSettings; on: (p: Partial<DividerSettings>) => void }) {
  return (
    <>
      <SettingsGroup title={t({ id: "builder.look", message: "Look" })}>
        <ColourField label={t({ id: "builder.colour", message: "Colour" })} value={s.color} onChange={(color) => on({ color })} swatches={swatches} />
        <NumberField label={t({ id: "builder.thickness", message: "Thickness" })} value={s.thickness} onChange={(thickness) => on({ thickness })} min={1} max={8} />
      </SettingsGroup>
      {around(s, on)}
    </>
  );
}

export function SpacerFields({ s, on }: { s: SpacerSettings; on: (p: Partial<SpacerSettings>) => void }) {
  return (
    <SettingsGroup title={t({ id: "builder.size", message: "Size" })}>
      <NumberField label={t({ id: "builder.height", message: "Height" })} value={s.height} onChange={(height) => on({ height })} min={4} max={160} step={4} />
    </SettingsGroup>
  );
}

export function RowFields({ s, on, swatches }: Common & { s: RowSettings; on: (p: Partial<RowSettings>) => void }) {
  return (
    <>
      <SettingsGroup title={t({ id: "builder.layout", message: "Columns" })}>
        <LayoutField split={s.split} onChange={(layout: Layout, split) => on({ layout, split })} />
        {s.split.length > 1 && (
          <>
            <NumberField label={t({ id: "builder.gap", message: "Space between" })} value={s.gap} onChange={(gap) => on({ gap })} min={0} max={48} />
            <ChoiceField
              label={t({ id: "builder.valign", message: "Align columns" })}
              value={s.valign}
              onChange={(valign) => on({ valign })}
              iconOnly
              options={[
                { value: "top", label: t({ id: "builder.valign_top", message: "Top" }), icon: <AlignVerticalJustifyStart /> },
                { value: "middle", label: t({ id: "builder.valign_middle", message: "Middle" }), icon: <AlignVerticalJustifyCenter /> },
                { value: "bottom", label: t({ id: "builder.valign_bottom", message: "Bottom" }), icon: <AlignVerticalJustifyEnd /> },
              ]}
            />
          </>
        )}
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.look", message: "Look" })}>
        <ColourField label={t({ id: "builder.background", message: "Background" })} value={s.background} onChange={(background) => on({ background })} swatches={swatches} allowNone />
        <ToggleField label={t({ id: "builder.bleed", message: "Full bleed" })} checked={s.bleed} onChange={(bleed) => on({ bleed })} note={t({ id: "builder.bleed_note", message: "The background runs across the whole window; the content stays centred." })} />
        <NumberField label={t({ id: "builder.padding", message: "Padding" })} value={s.padding} onChange={(padding) => on({ padding })} min={0} max={64} />
        <NumberField label={t({ id: "builder.corners", message: "Corners" })} value={s.radius} onChange={(radius) => on({ radius })} min={0} max={24} />
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.on_phone", message: "On a phone" })}>
        {s.split.length > 1 && (
          <>
            <ToggleField label={t({ id: "builder.stack", message: "Columns one under the other" })} checked={s.stack} onChange={(stack) => on({ stack, reverse: stack && s.reverse })} />
            <When on={s.stack}>
              <ToggleField label={t({ id: "builder.reverse", message: "Last column first" })} checked={s.reverse} onChange={(reverse) => on({ reverse })} note={t({ id: "builder.reverse_note", message: "For a zigzag: the image above its text on every row." })} />
            </When>
          </>
        )}
        <ChoiceField
          stacked
          label={t({ id: "builder.show_on", message: "Show on" })}
          value={s.hide}
          onChange={(hide) => on({ hide })}
          options={[
            { value: "none", label: t({ id: "builder.show_all", message: "Everywhere" }) },
            { value: "phone", label: t({ id: "builder.show_computer", message: "Computers" }) },
            { value: "computer", label: t({ id: "builder.show_phone", message: "Phones" }) },
          ]}
        />
        <When on={s.hide !== "none"}>
          <p className="text-xs text-muted-foreground">{t({ id: "builder.hide_note", message: "Best effort: some Gmail apps show every row." })}</p>
        </When>
      </SettingsGroup>
      {around(s, on)}
    </>
  );
}

/** The column's top for a selected block: what it is, a way back, and its actions. */
export function BlockHeader({ kind, actions, onClose }: { kind: BlockKind; actions: BlockActions; onClose: () => void }) {
  return (
    <div className="sticky top-0 z-10 bg-(--panel)">
      <SettingsHeader icon={BLOCK_ICONS[kind]} title={blockName(kind)} onClose={onClose} />
      <ActionButtons a={actions} />
    </div>
  );
}
