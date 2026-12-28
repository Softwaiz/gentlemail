"use client";

import { AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, ArrowDown, ArrowUp, BookmarkPlus, Copy, LoaderCircle, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { type ReactNode, memo, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { PopoverSheet } from "@/app/components/ui/popover-sheet";
import { IconButton } from "@/app/components/ui/icon-button";
import { type Align, type Layout, NETWORKS, type Network } from "@/lib/campaigns/document";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/components/ui/select";
import { t } from "@lingui/core/macro";
import { AlignField, AroundField, ChoiceField, ColourField, DateTimeField, ImageField, LayoutField, LinkField, ListField, NumberField, TextAreaField, TextField, TimeZoneField, ToggleField } from "../fields";
import type { ButtonSettings, CardSettings, CodeSettings, EventSettings, DividerSettings, HeadingSettings, ImageSettings, MenuSettings, QuoteSettings, RowSettings, SocialSettings, SpacerSettings, TableSettings, TextSettings, VideoSettings } from "../model";
import type { BlockKind } from "../new-block";
import { BLOCK_ICONS, blockName } from "../panels";
import { SettingsGroup, SettingsHeader } from "./group";

/*
 * The right column with a block selected (PRD 36): its actions, then its settings grouped as the app's settings are.
 * Each block's settings draw what they're given and say what changed; the builder applies it.
 */

export type BlockActions = {
  canUp: boolean;
  canDown: boolean;
  onUp: () => void;
  onDown: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  /** Keeps it to drop into any campaign, under a name. True once saved. */
  onSave?: (name: string) => Promise<boolean>;
};

type Common = {
  /** The colours already in the email, offered first in every colour picker. */
  swatches: string[];
};

const appear = { duration: 0.2, ease: [0.22, 1, 0.36, 1] } as const;

/** Shows its settings only when `on`, growing in and out instead of jumping. Room on every side for a ring or a thumb, which it would cut while it hides what spills out. */
function When({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {on && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0, transition: { duration: 0.14 } }}
          transition={appear}
          className="-m-1 overflow-hidden p-1"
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
      {!compact && a.onSave && <SaveBlockButton onSave={a.onSave} />}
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
        <LinkField label={t({ id: "builder.link_on_click", message: "Link when clicked (optional)" })} value={s.href} onChange={(href) => on({ href })} />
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

export function RowFields({ s, on, swatches, image }: Common & { s: RowSettings; on: (p: Partial<RowSettings>) => void; image?: Picture }) {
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
        {image && (
          <>
            <span className="text-xs font-medium text-muted-foreground">{t({ id: "builder.background_image", message: "Background picture" })}</span>
            {picture(image)}
            <When on={!!s.image}>
              <p className="text-xs text-muted-foreground">{t({ id: "builder.background_image_note", message: "Some Outlook apps show the colour instead: choose one that the text reads well on too." })}</p>
            </When>
          </>
        )}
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
/** Drawn again only when what it shows changes (its kind, the actions offered): not for each letter typed below it. */
export const BlockHeader = memo(function BlockHeader({ kind, actions, onClose }: { kind: BlockKind; actions: BlockActions; onClose: () => void }) {
  return (
    <div className="sticky top-0 z-10 bg-(--panel)">
      <SettingsHeader icon={BLOCK_ICONS[kind]} title={blockName(kind)} onClose={onClose} />
      <ActionButtons a={actions} />
    </div>
  );
});

/** An optional picture of a block (a card's, a quote's photo, a row's background): shown, replaced, taken away. */
export type Picture = { preview: string; busy: boolean; onReplace: (f: File) => void; onRemove: () => void };

const picture = (p: Picture) => <ImageField src={p.preview} fit="contain" shape="original" focus={{ x: 50, y: 50 }} onFocus={() => {}} onReplace={p.onReplace} onRemove={p.onRemove} busy={p.busy} />;

const sizeAndPlace = (s: { width: number; align: Align; radius: number }, on: (p: object) => void) => (
  <SettingsGroup title={t({ id: "builder.size", message: "Size" })}>
    <NumberField label={t({ id: "builder.width", message: "Width" })} value={s.width} onChange={(width) => on({ width })} min={10} max={100} unit="%" />
    <AlignField value={s.align} onChange={(align) => on({ align })} />
    <NumberField label={t({ id: "builder.corners", message: "Corners" })} value={s.radius} onChange={(radius) => on({ radius })} min={0} max={48} />
  </SettingsGroup>
);

export function VideoFields({ s, on, thumbnail, fetching }: { s: VideoSettings; on: (p: Partial<VideoSettings>) => void; thumbnail: Picture; fetching: boolean }) {
  return (
    <>
      <SettingsGroup title={t({ id: "builder.block.video", message: "Video" })}>
        <LinkField label={t({ id: "builder.video_link", message: "Link to the video" })} value={s.url} onChange={(url) => on({ url })} />
        <p className="text-xs text-muted-foreground">
          {t({ id: "builder.video_note", message: "Email apps don't play videos: the email shows its picture with a play mark, which opens the video. A YouTube or Vimeo link brings its picture." })}
        </p>
        {picture({ ...thumbnail, busy: thumbnail.busy || fetching })}
        <TextField
          label={t({ id: "builder.alt", message: "Alt text" })}
          value={s.alt}
          onChange={(alt) => on({ alt })}
          placeholder={t({ id: "builder.video_alt_placeholder", message: "What the video is about" })}
          warn={s.src && !s.alt.trim() ? t({ id: "builder.alt_empty", message: "Describe it for people who can't see images, and for inboxes that hide them." }) : undefined}
        />
      </SettingsGroup>
      {sizeAndPlace(s, on)}
      {around(s, on)}
    </>
  );
}

const NETWORK_LABELS: Record<Network, () => string> = {
  facebook: () => "Facebook",
  instagram: () => "Instagram",
  x: () => "X",
  linkedin: () => "LinkedIn",
  youtube: () => "YouTube",
  tiktok: () => "TikTok",
  threads: () => "Threads",
  bluesky: () => "Bluesky",
  mastodon: () => "Mastodon",
  pinterest: () => "Pinterest",
  github: () => "GitHub",
  website: () => t({ id: "builder.network_website", message: "Website" }),
  email: () => t({ id: "builder.network_email", message: "Email" }),
};

export function SocialFields({ s, on }: { s: SocialSettings; on: (p: Partial<SocialSettings>) => void }) {
  return (
    <>
      <SettingsGroup title={t({ id: "builder.links", message: "Links" })}>
        <ListField
          label={t({ id: "builder.social_links", message: "Icons, in order" })}
          items={s.links}
          onChange={(links) => on({ links })}
          make={() => ({ network: NETWORKS.find((n) => !s.links.some((l) => l.network === n)) ?? "website", href: "" })}
          addLabel={t({ id: "builder.add_icon", message: "Icon" })}
          row={(l, set) => (
            <>
              <Select value={l.network} onValueChange={(network) => set({ network: network as Network })}>
                <SelectTrigger className="h-9 w-full" aria-label={t({ id: "builder.network", message: "Network" })}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {NETWORKS.map((n) => (
                    <SelectItem key={n} value={n}>
                      {NETWORK_LABELS[n]()}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {l.network === "email" ? (
                <TextField label={t({ id: "builder.email_address", message: "Email address" })} value={l.href} onChange={(href) => set({ href })} placeholder={t({ id: "builder.email_placeholder", message: "hello@example.com" })} />
              ) : (
                <LinkField label={t({ id: "builder.link", message: "Link" })} value={l.href} onChange={(href) => set({ href })} required />
              )}
            </>
          )}
        />
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.look", message: "Look" })}>
        <ChoiceField
          label={t({ id: "builder.icon_style", message: "Icons" })}
          value={s.style}
          onChange={(style) => on({ style })}
          options={[
            { value: "colour", label: t({ id: "builder.icons_colour", message: "Colour" }) },
            { value: "dark", label: t({ id: "builder.icons_dark", message: "Dark" }) },
            { value: "light", label: t({ id: "builder.icons_light", message: "Light" }) },
          ]}
        />
        <NumberField label={t({ id: "builder.icon_size", message: "Size" })} value={s.size} onChange={(size) => on({ size })} min={20} max={48} step={2} />
        <NumberField label={t({ id: "builder.gap", message: "Space between" })} value={s.gap} onChange={(gap) => on({ gap })} min={0} max={32} />
        <AlignField value={s.align} onChange={(align) => on({ align })} />
      </SettingsGroup>
      {around(s, on)}
    </>
  );
}

export function MenuFields({
  s,
  on,
  onLinks,
  swatches,
  local,
}: Common & {
  s: MenuSettings;
  on: (p: Partial<MenuSettings>) => void;
  /** Links added, removed or moved: `order` says where each was, so every language's words move with them. */
  onLinks?: (items: MenuSettings["items"], order: number[]) => void;
  local: boolean;
}) {
  return (
    <>
      <SettingsGroup title={t({ id: "builder.links", message: "Links" })}>
        <ListField
          label={t({ id: "builder.menu_links", message: "Links, in order" })}
          items={s.items}
          onChange={(items, order) => (order && onLinks ? onLinks(items, order) : on({ items }))}
          make={() => ({ label: "", href: "" })}
          addLabel={t({ id: "builder.add_link", message: "Link" })}
          fixed={local}
          row={(it, set) => (
            <>
              <TextField label={t({ id: "builder.label", message: "Label" })} value={it.label} onChange={(label) => set({ label })} />
              <LinkField label={t({ id: "builder.link", message: "Link" })} value={it.href} onChange={(href) => set({ href })} />
            </>
          )}
        />
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.look", message: "Look" })}>
        <ColourField label={t({ id: "builder.colour", message: "Colour" })} value={s.color} onChange={(color) => on({ color })} swatches={swatches} allowNone noneLabel={t({ id: "builder.colour_links", message: "The links'" })} />
        <ChoiceField
          label={t({ id: "builder.separator", message: "Between" })}
          value={s.separator}
          onChange={(separator) => on({ separator })}
          options={[
            { value: "dot", label: "·" },
            { value: "bar", label: "|" },
            { value: "none", label: t({ id: "builder.separator_none", message: "Space" }) },
          ]}
        />
        <ToggleField label={t({ id: "builder.bold", message: "Bold" })} checked={s.bold} onChange={(bold) => on({ bold })} />
        <NumberField label={t({ id: "builder.font_size", message: "Text size" })} value={s.size} onChange={(size) => on({ size })} min={11} max={22} />
        <AlignField value={s.align} onChange={(align) => on({ align })} />
      </SettingsGroup>
      {around(s, on)}
    </>
  );
}

export function CardFields({ s, on, swatches, image }: Common & { s: CardSettings; on: (p: Partial<CardSettings>) => void; image: Picture }) {
  return (
    <>
      <SettingsGroup title={t({ id: "builder.image", message: "Image" })}>
        {picture(image)}
        <TextField label={t({ id: "builder.alt", message: "Alt text" })} value={s.alt} onChange={(alt) => on({ alt })} placeholder={t({ id: "builder.alt_placeholder", message: "What the image shows" })} />
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.words", message: "Words and link" })}>
        <TextField label={t({ id: "builder.card_heading", message: "Heading" })} value={s.heading} onChange={(heading) => on({ heading })} />
        <TextAreaField label={t({ id: "builder.card_text", message: "Text" })} value={s.text} onChange={(text) => on({ text })} />
        <TextField label={t({ id: "builder.button_label", message: "Button" })} value={s.label} onChange={(label) => on({ label })} placeholder={t({ id: "builder.card_button_placeholder", message: "Shop now" })} />
        <LinkField label={t({ id: "builder.link_on_click", message: "Link when clicked (optional)" })} value={s.href} onChange={(href) => on({ href })} />
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.look", message: "Look" })}>
        <ColourField label={t({ id: "builder.background", message: "Background" })} value={s.background} onChange={(background) => on({ background })} swatches={swatches} allowNone />
        {textColour(swatches, s.color, (color) => on({ color }))}
        <ColourField label={t({ id: "builder.button_background", message: "Button" })} value={s.buttonBackground} onChange={(buttonBackground) => on({ buttonBackground })} swatches={swatches} />
        <ColourField label={t({ id: "builder.button_text", message: "Button text" })} value={s.buttonColor} onChange={(buttonColor) => on({ buttonColor })} swatches={swatches} />
        <NumberField label={t({ id: "builder.padding", message: "Padding" })} value={s.padding} onChange={(padding) => on({ padding })} min={0} max={48} />
        <NumberField label={t({ id: "builder.corners", message: "Corners" })} value={s.radius} onChange={(radius) => on({ radius })} min={0} max={32} />
        <AlignField value={s.align} onChange={(align) => on({ align })} />
      </SettingsGroup>
      {around(s, on)}
    </>
  );
}

export function QuoteFields({ s, on, swatches, photo }: Common & { s: QuoteSettings; on: (p: Partial<QuoteSettings>) => void; photo: Picture }) {
  return (
    <>
      <SettingsGroup title={t({ id: "builder.words", message: "Words and link" })}>
        <TextAreaField label={t({ id: "builder.quote_text", message: "What they said" })} value={s.text} onChange={(text) => on({ text })} rows={4} />
        <TextField label={t({ id: "builder.quote_name", message: "Name" })} value={s.name} onChange={(name) => on({ name })} />
        <TextField label={t({ id: "builder.quote_role", message: "Role or company" })} value={s.role} onChange={(role) => on({ role })} />
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.photo", message: "Photo" })}>{picture(photo)}</SettingsGroup>
      <SettingsGroup title={t({ id: "builder.look", message: "Look" })}>
        {textColour(swatches, s.color, (color) => on({ color }))}
        <When on={s.align === "left"}>
          <ColourField label={t({ id: "builder.accent", message: "Bar" })} value={s.accent} onChange={(accent) => on({ accent })} swatches={swatches} />
        </When>
        <NumberField label={t({ id: "builder.font_size", message: "Text size" })} value={s.size} onChange={(size) => on({ size })} min={14} max={28} />
        <AlignField value={s.align} onChange={(align) => on({ align })} />
      </SettingsGroup>
      {around(s, on)}
    </>
  );
}

/** A table's look. Its cells are typed, and its rows and columns changed, in the email itself (canvas.tsx). */
export function TableFields({ s, on, swatches, local }: Common & { s: TableSettings; on: (p: Partial<TableSettings>) => void; local: boolean }) {
  return (
    <>
      <p className="px-1 text-sm text-muted-foreground">
        {local
          ? t({ id: "builder.table_hint_local", message: "Click a cell in the email to type its words in this language. Rows and columns are changed in the main language." })
          : t({ id: "builder.table_hint", message: "Click a cell in the email to type in it. Its bar adds, removes and moves rows and columns." })}
      </p>
      <SettingsGroup title={t({ id: "builder.look", message: "Look" })}>
        <ToggleField label={t({ id: "builder.table_header", message: "First row is a header" })} checked={s.header} onChange={(header) => on({ header })} />
        <ToggleField label={t({ id: "builder.table_stripes", message: "Stripes" })} checked={s.stripes} onChange={(stripes) => on({ stripes })} />
        <ColourField label={t({ id: "builder.lines", message: "Lines" })} value={s.border} onChange={(border) => on({ border })} swatches={swatches} />
        <NumberField label={t({ id: "builder.font_size", message: "Text size" })} value={s.size} onChange={(size) => on({ size })} min={12} max={18} />
        <AlignField value={s.align} onChange={(align) => on({ align })} />
      </SettingsGroup>
      {around(s, on)}
    </>
  );
}

export function CodeFields({ s, on, swatches }: Common & { s: CodeSettings; on: (p: Partial<CodeSettings>) => void }) {
  return (
    <>
      <SettingsGroup title={t({ id: "builder.words", message: "Words and link" })}>
        <TextField label={t({ id: "builder.code", message: "Code" })} value={s.code} onChange={(code) => on({ code })} placeholder={t({ id: "builder.code_placeholder", message: "WELCOME10" })} />
        <TextField label={t({ id: "builder.caption", message: "Line above it" })} value={s.caption} onChange={(caption) => on({ caption })} placeholder={t({ id: "builder.caption_placeholder", message: "Your code for 10% off" })} />
      </SettingsGroup>
      <SettingsGroup title={t({ id: "builder.look", message: "Look" })}>
        {textColour(swatches, s.color, (color) => on({ color }))}
        <ColourField label={t({ id: "builder.background", message: "Background" })} value={s.background} onChange={(background) => on({ background })} swatches={swatches} />
        <ColourField label={t({ id: "builder.border_colour", message: "Border" })} value={s.border} onChange={(border) => on({ border })} swatches={swatches} />
        <NumberField label={t({ id: "builder.font_size", message: "Text size" })} value={s.size} onChange={(size) => on({ size })} min={16} max={40} step={2} />
      </SettingsGroup>
      {around(s, on)}
    </>
  );
}

/**
 * An event: what, when (the wall time where it happens, in its zone), where, and the words of its Add to calendar
 * button. In another language only the words change: the times are the same everywhere.
 */
export function EventFields({ s, on, swatches, local }: Common & { s: EventSettings; on: (p: Partial<EventSettings>) => void; local?: boolean }) {
  const endsBefore = !!s.start && !!s.end && s.end <= s.start;
  return (
    <>
      <SettingsGroup title={t({ id: "builder.event_what", message: "What and where" })}>
        <TextField label={t({ id: "builder.event_title", message: "Title" })} value={s.heading} onChange={(heading) => on({ heading })} placeholder={t({ id: "builder.event_title_placeholder", message: "Winter open house" })} />
        <TextField label={t({ id: "builder.event_place", message: "Place" })} value={s.location} onChange={(location) => on({ location })} placeholder={t({ id: "builder.event_place_placeholder", message: "12 rue des Copeaux, Lyon" })} />
        <TextAreaField label={t({ id: "builder.event_details", message: "Details" })} value={s.details} onChange={(details) => on({ details })} />
        <TextField label={t({ id: "builder.button_label", message: "Button" })} value={s.label} onChange={(label) => on({ label })} placeholder={t({ id: "builder.event_button_placeholder", message: "Add to calendar" })} />
      </SettingsGroup>
      {!local && (
        <SettingsGroup title={t({ id: "builder.event_when", message: "When" })}>
          <DateTimeField
            label={t({ id: "builder.event_start", message: "Starts" })}
            value={s.start}
            onChange={(start) => on({ start })}
            warn={!s.start ? t({ id: "builder.event_no_start", message: "Without a start, the event and its button aren't sent." }) : undefined}
          />
          <DateTimeField
            label={t({ id: "builder.event_end", message: "Ends" })}
            value={s.end}
            onChange={(end) => on({ end })}
            warn={endsBefore ? t({ id: "builder.event_end_before", message: "It ends before it starts: calendars will make it an hour long." }) : undefined}
          />
          <TimeZoneField label={t({ id: "builder.event_zone", message: "Time zone" })} value={s.timezone} onChange={(timezone) => on({ timezone })} />
        </SettingsGroup>
      )}
      {!local && (
        <SettingsGroup title={t({ id: "builder.look", message: "Look" })}>
          {textColour(swatches, s.color, (color) => on({ color }))}
          <ColourField label={t({ id: "builder.background", message: "Background" })} value={s.background} onChange={(background) => on({ background })} swatches={swatches} />
          <ColourField label={t({ id: "builder.button_background", message: "Button" })} value={s.buttonBackground} onChange={(buttonBackground) => on({ buttonBackground })} swatches={swatches} />
          <ColourField label={t({ id: "builder.button_text", message: "Button text" })} value={s.buttonColor} onChange={(buttonColor) => on({ buttonColor })} swatches={swatches} />
          <NumberField label={t({ id: "builder.corners", message: "Corners" })} value={s.radius} onChange={(radius) => on({ radius })} min={0} max={32} />
          <AlignField value={s.align} onChange={(align) => on({ align })} />
        </SettingsGroup>
      )}
      {!local && around(s, on)}
    </>
  );
}

/** Saving a block for later: a name, next to the button, in a popover (a sheet on a phone). */
function SaveBlockButton({ onSave }: { onSave: (name: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    const ok = await onSave(name.trim());
    setBusy(false);
    if (ok) {
      setOpen(false);
      setName("");
    }
  };
  return (
    <PopoverSheet
      open={open}
      onOpenChange={setOpen}
      label={t({ id: "builder.save_block", message: "Save this block" })}
      anchor={
        <IconButton size="sm" label={t({ id: "builder.save_block", message: "Save this block" })} onClick={() => setOpen(true)}>
          <BookmarkPlus />
        </IconButton>
      }
    >
      <form
        className="grid gap-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <p className="text-sm font-medium">{t({ id: "builder.save_block", message: "Save this block" })}</p>
        <p className="text-xs text-muted-foreground">{t({ id: "builder.save_block_hint", message: "It joins Saved in the blocks, to drop into any campaign, with its images." })}</p>
        <Input variant="inset" value={name} onChange={(e) => setName(e.target.value)} placeholder={t({ id: "builder.save_block_name", message: "Footer band, signature…" })} aria-label={t({ id: "builder.block_name", message: "Name" })} autoFocus maxLength={120} />
        <Button type="submit" variant="raised" size="sm" disabled={!name.trim() || busy} className="justify-self-end">
          {busy ? <LoaderCircle className="animate-spin" /> : <BookmarkPlus />} {t({ id: "builder.save_block_button", message: "Save" })}
        </Button>
      </form>
    </PopoverSheet>
  );
}
