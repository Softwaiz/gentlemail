"use client";

import { useCallback, useMemo, useRef } from "react";
import { t } from "@lingui/core/macro";
import { type Condition, type Item, everyItem, isLogic } from "@/lib/campaigns/document";
import { applyTheme, currentTheme, themeById } from "@/lib/campaigns/document/themes";
import { useBuilder, useBuilderActions, useBuilderProps } from "../context";
import { useBlockActions } from "../hooks/block-actions";
import { openOf, useEmailChecks, usePerson } from "../hooks/email";
import { useImages } from "../hooks/images";
import { type FieldChoice, LogicFields, ShowIfGroup } from "../logic";
import { MistakesNote } from "../mistakes";
import { type ButtonSettings, type CardSettings, type CodeSettings, type DividerSettings, type EventSettings, type HeadingSettings, type ImageSettings, type MenuSettings, type QuoteSettings, type RowSettings, type SocialSettings, type SpacerSettings, type TableSettings, type TextSettings, type VideoSettings, coloursOf, findItem, itemsIn, settingsOf } from "../model";
import { describeItem } from "../panels";
import { BlockHeader, ButtonFields, CardFields, CodeFields, DividerFields, EventFields, HeadingFields, ImageFields, MenuFields, type Picture, QuoteFields, RowFields, SocialFields, SpacerFields, TableFields, TextFields, VideoFields } from "./blocks";
import { EmailChecksNote, EmailSettings } from "./email";

/**
 * The right column: the settings of a block, or of the whole email (`id` null). It's told which one rather than reading
 * what's selected: while a panel fades out for the next, it keeps showing the block it was about.
 */
export function SettingsPanel({ id }: { id: string | null }) {
  return id ? <BlockSettings id={id} /> : <WholeEmail />;
}

function useSwatches() {
  const doc = useBuilder((s) => s.now.doc);
  return useMemo(() => coloursOf(doc), [doc]);
}

function WholeEmail() {
  const doc = useBuilder((s) => s.now.doc);
  const { changeDoc, select } = useBuilderActions();
  const checks = useEmailChecks();
  return (
    <EmailSettings
      style={doc.root.props}
      onChange={(props) => changeDoc((d) => ({ ...d, root: { props } }))}
      swatches={useSwatches()}
      theme={currentTheme(doc)}
      onTheme={(id) => {
        const theme = themeById(id);
        if (theme) changeDoc((d) => applyTheme(d, theme));
      }}
      checks={<EmailChecksNote checks={checks} onAlt={() => checks.missingAlt[0] && select(checks.missingAlt[0])} />}
    />
  );
}

/** The last value there was: a deleted block's panel still shows it while it fades out. */
function useLast<T>(value: T | null): T | null {
  const last = useRef(value);
  if (value) last.current = value;
  return last.current;
}

function BlockSettings({ id }: { id: string }) {
  const item = useLast(useBuilder((s) => findItem(s.view.content, id)));
  const actions = useLast(useBlockActions(id));
  const problems = useBuilder((s) => s.problems);
  const { languages, defaultLanguage } = useBuilderProps();
  const local = useBuilder((s) => s.language) !== defaultLanguage;
  const { select } = useBuilderActions();
  const close = useCallback(() => select(null), [select]);
  if (!item || !actions) return null;
  return (
    <>
      <BlockHeader kind={describeItem(item).kind} onClose={close} actions={actions} />
      <MistakesNote problems={problems.filter((x) => x.block === id)} languages={languages.length} />
      {isLogic(item) ? (
        local ? (
          <p className="px-4 py-4 text-xs text-muted-foreground">{t({ id: "builder.logic.same_everywhere", message: "Conditions are the same in every language: change them in the default one." })}</p>
        ) : (
          <LogicSettings item={item} />
        )
      ) : (
        <>
          <Fields item={item} local={local} />
          {!local && <ShowIfSettings item={item} />}
        </>
      )}
    </>
  );
}

/** A block's own fields, by kind. In another language, its words go to that language and the rest to the layout. */
function Fields({ item, local }: { item: Item; local: boolean }) {
  const { id } = item.props;
  const { imageUrl, draw } = useBuilderProps();
  const { changeSettings, changeBlock, changeMenu } = useBuilderActions();
  const busy = useBuilder((s) => s.busy);
  const fetching = useBuilder((s) => s.fetching === id);
  const images = useImages();
  const swatches = useSwatches();

  const on = (patch: object) => changeSettings(id, item.type, patch as Record<string, unknown>);
  const s: unknown = settingsOf(item);
  const drawn = (image: string) => (image ? draw(imageUrl(image)) : "");
  const pictureOf = (key: string, src: string): Picture => ({
    preview: drawn(src),
    busy: busy === `${id}:${key}`,
    onReplace: (f) => images.replaceIn(id, key, f),
    onRemove: () => changeBlock(id, { [key]: "" }),
  });

  switch (describeItem(item).kind) {
    case "Heading":
      return <HeadingFields s={s as HeadingSettings} on={on} swatches={swatches} />;
    case "Text":
      return <TextFields s={s as TextSettings} on={on} swatches={swatches} />;
    case "Image": {
      const img = s as ImageSettings;
      // The crop frame is drawn over the original.
      const src = img.fit === "cover" ? img.original || img.src : img.src;
      return <ImageFields s={img} on={on} swatches={swatches} preview={drawn(src)} busy={busy === id} onReplace={(file) => images.replace(id, file)} />;
    }
    case "Button":
      return <ButtonFields s={s as ButtonSettings} on={on} swatches={swatches} />;
    case "Divider":
      return <DividerFields s={s as DividerSettings} on={on} swatches={swatches} />;
    case "Spacer":
      return <SpacerFields s={s as SpacerSettings} on={on} />;
    case "Row":
      return <RowFields s={s as RowSettings} on={on} swatches={swatches} image={pictureOf("image", (s as RowSettings).image)} />;
    case "Video": {
      const v = s as VideoSettings;
      return <VideoFields s={v} on={on} fetching={fetching} thumbnail={{ ...pictureOf("src", v.src), onReplace: (f) => images.replaceVideo(id, f), onRemove: () => on({ src: "", original: "" }) }} />;
    }
    case "Social":
      return <SocialFields s={s as SocialSettings} on={on} />;
    case "Menu":
      return <MenuFields s={s as MenuSettings} on={on} onLinks={(items, order) => changeMenu(id, items, order)} swatches={swatches} local={local} />;
    case "Card":
      return <CardFields s={s as CardSettings} on={on} swatches={swatches} image={pictureOf("src", (s as CardSettings).src)} />;
    case "Quote":
      return <QuoteFields s={s as QuoteSettings} on={on} swatches={swatches} photo={pictureOf("src", (s as QuoteSettings).src)} />;
    case "Table":
      return <TableFields s={s as TableSettings} on={on} swatches={swatches} local={local} />;
    case "Code":
      return <CodeFields s={s as CodeSettings} on={on} swatches={swatches} />;
    case "Event":
      return <EventFields s={s as EventSettings} on={on} swatches={swatches} local={local} />;
    default:
      return null;
  }
}

/** What a condition can be about: inside a Repeat its item, then the lists' fields, and each person's own details. */
function useConditionFields(id: string): FieldChoice[] {
  const { fields } = useBuilderProps();
  const content = useBuilder((s) => s.now.doc.content);
  // Innermost first, as they're met on the way out.
  const items = itemsIn(content)
    .filter((it) => it.type === "Repeat" && everyItem(it.props.branches[0].content).some((x) => x.props.id === id))
    .reverse()
    .flatMap((it) => (it.type === "Repeat" ? [{ key: it.props.as, label: it.props.as }, { key: "forloop.index", label: "forloop.index" }] : []));
  return [
    ...items,
    ...fields.map((f) => ({ key: f.key, label: f.label })),
    { key: "first_name", label: t({ id: "builder.field.first_name", message: "First name" }) },
    { key: "last_name", label: t({ id: "builder.field.last_name", message: "Last name" }) },
    { key: "email", label: t({ id: "builder.field.email", message: "Email address" }) },
    { key: "language", label: t({ id: "builder.field.language", message: "Language" }) },
  ];
}

function LogicSettings({ item }: { item: Extract<Item, { type: "If" | "Switch" | "Repeat" }> }) {
  const { id } = item.props;
  const a = useBuilderActions();
  const opened = useBuilder((s) => s.opened);
  const person = usePerson();
  return (
    <LogicFields
      block={item}
      fields={useConditionFields(id)}
      a={{
        open: openOf(item, opened, person),
        onOpen: (branch) => a.openBranch(id, branch),
        onBranch: (branch, patch) => a.changeBranch(id, branch, patch),
        onAdd: () => a.addBranch(id),
        onAddElse: () => a.addElse(id),
        onRemove: (branch) => a.removeBranch(id, branch),
        onMove: (branch, by) => a.moveBranch(id, branch, by),
        onProps: (patch) => a.changeBlock(id, patch, { merge: `logic:${id}` }),
      }}
    />
  );
}

function ShowIfSettings({ item }: { item: Item }) {
  const { id } = item.props;
  const { changeBlock } = useBuilderActions();
  return <ShowIfGroup when={(item.props as { when?: Condition }).when} onChange={(when) => changeBlock(id, { when }, { merge: `when:${id}` })} fields={useConditionFields(id)} />;
}
