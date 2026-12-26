"use client";

import { useCallback, useState } from "react";
import { LOGIC_FIELDS, NEWSLETTER, PEOPLE, PIECES, SAVED_BLOCKS, TEST_SETS, WITH_LOGIC, WITH_MISTAKES, footer as sampleFooter, imageUrl as sampleImageUrl, person as samplePerson, withDrawings } from "@/lib/campaigns/document/sample";
import type { Device } from "./store";
import type { Saver, Uploader } from "./types";
import { Builder } from ".";

/** The made-up lists' fields, offered as variables (names people gave them, so not translated). */
const SAMPLE_FIELDS = [
  { key: "company", label: "Company" },
  { key: "favourite_piece", label: "Favourite piece" },
];

let counter = 0;

/**
 * The builder on the made-up newsletter, for stories and `/campaigns/builder-preview`: saving is pretended, and an
 * image picked stays in this tab (read as a data: address, which the app's content policy shows).
 */
export function BuilderPreview({
  name,
  back,
  initialDevice,
  initialSelected,
  empty = false,
  pieces = false,
  mistakes = false,
  logic = false,
  languages,
}: {
  name: string;
  back: string;
  initialDevice?: Device;
  initialSelected?: string | null;
  /** Start from an empty email instead of the newsletter. */
  empty?: boolean;
  /** Start from the newsletter with every other kind of block in it. */
  pieces?: boolean;
  /** Start from the newsletter with Liquid mistakes in it. */
  mistakes?: boolean;
  /** Start from the newsletter with logic blocks in it, seen as made-up people with a plan, a city and favourites. */
  logic?: boolean;
  /** Languages to write it in (a French version's words start from the default's). */
  languages?: string[];
}) {
  const [picked, setPicked] = useState<Record<string, string>>({});
  const imageUrl = useCallback((id: string) => picked[id] ?? sampleImageUrl(id), [picked]);
  const upload: Uploader = (file) =>
    new Promise((resolve) => {
      const id = `f1000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
      const reader = new FileReader();
      reader.onload = () => {
        setPicked((p) => ({ ...p, [id]: String(reader.result) }));
        resolve({ ok: true, image: id });
      };
      reader.readAsDataURL(file);
    });
  const save: Saver = () => new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 400));
  return (
    <Builder
      name={name}
      back={back}
      document={empty ? { ...NEWSLETTER, content: [] } : pieces ? PIECES : mistakes ? WITH_MISTAKES : logic ? WITH_LOGIC : NEWSLETTER}
      languages={languages}
      defaultLanguage={languages?.[0] ?? "en"}
      person={samplePerson}
      people={logic ? PEOPLE : undefined}
      footer={sampleFooter}
      subject="December"
      preview="Three new pieces"
      imageUrl={imageUrl}
      draw={withDrawings}
      fields={logic ? LOGIC_FIELDS : SAMPLE_FIELDS}
      save={save}
      upload={upload}
      initialDevice={initialDevice}
      initialSelected={initialSelected}
      savedBlocks={SAVED_BLOCKS}
      saveBlock={(item, name) => new Promise((resolve) => setTimeout(() => resolve({ ok: true, block: { id: `saved-${++counter}`, name, item } }), 300))}
      placeBlock={(id) => {
        const found = SAVED_BLOCKS.find((b) => b.id === id);
        return Promise.resolve(found ? { ok: true as const, item: found.item } : { ok: false as const, error: "Gone" });
      }}
      deleteBlock={() => Promise.resolve({ ok: true })}
      testSets={logic ? TEST_SETS : undefined}
      saveTestSet={({ id, name, values }) => new Promise((resolve) => setTimeout(() => resolve({ ok: true, set: { id: id ?? `set-${++counter}`, name, values } }), 300))}
      deleteTestSet={() => Promise.resolve({ ok: true })}
    />
  );
}
