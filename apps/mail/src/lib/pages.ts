/**
 * The page numbers a pager shows: the first and the last, the current page with one on each side, and a gap
 * ("…") wherever pages are left out. Always the same number of items once there are enough pages, so the buttons
 * don't jump around as you move: 1 2 3 4 5 … 53, 1 … 25 26 27 … 53, 1 … 49 50 51 52 53. Seven items fit on a phone.
 */
export type PageItem = number | "gap";

const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

export function pageItems(page: number, pages: number, edge = 1, around = 1): PageItem[] {
  // Every page fits in the slots: edges, current with its neighbours, and the two gaps.
  if (pages <= 2 * edge + 2 * around + 3) return range(1, pages);
  const current = Math.min(Math.max(1, page), pages);
  // The middle run keeps its width: near either end it slides instead of shrinking.
  const start = Math.max(edge + 2, Math.min(current - around, pages - edge - 2 * around - 1));
  const end = Math.min(pages - edge - 1, Math.max(current + around, edge + 2 * around + 2));
  return [
    ...range(1, edge),
    ...(start === edge + 2 ? [edge + 1] : ["gap" as const]),
    ...range(start, end),
    ...(end === pages - edge - 1 ? [pages - edge] : ["gap" as const]),
    ...range(pages - edge + 1, pages),
  ];
}
