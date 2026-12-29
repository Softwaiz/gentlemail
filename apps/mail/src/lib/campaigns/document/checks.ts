/*
 * What the builder points out before sending (PRD 36, phase 6), without stopping anything: an email Gmail would cut
 * short, and pictures without a description. Pure, so its tests run it directly.
 */
import { type EmailDocument, blocksOf } from "./index.ts";

/** Gmail shows "[Message clipped]" and hides the rest (the footer and its unsubscribe link with it) above about 102 KB. */
export const GMAIL_CLIP = 102 * 1024;

export type EmailChecks = { bytes: number; clipped: boolean; missingAlt: string[] };

/** The checks for a design and the HTML it makes for one person (the one a preview shows). */
export function emailChecks(doc: EmailDocument, html: string): EmailChecks {
  const bytes = new TextEncoder().encode(html).length;
  const missingAlt = blocksOf(doc)
    .filter((b) => (b.type === "Image" || b.type === "Card" || b.type === "Video") && !!b.props.src && !b.props.alt.trim())
    .map((b) => b.props.id);
  return { bytes, clipped: bytes > GMAIL_CLIP, missingAlt };
}
