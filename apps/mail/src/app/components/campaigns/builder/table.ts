/*
 * A table's shape changed on the canvas (PRD 36, amendment "editing a table on the canvas"): a row or a column added,
 * removed or moved. Pure, so the store's tests run it in Node. The same change is made to the table and to each other
 * language's words for it, which go by position, so no translation ends up in another cell.
 */

/** At most this many rows and columns, as the document allows (document/index.ts). */
export const TABLE_ROWS = 30;
export const TABLE_COLS = 6;

export type TableChange =
  | { kind: "addRow"; at: number }
  | { kind: "addColumn"; at: number }
  | { kind: "removeRow"; at: number }
  | { kind: "removeColumn"; at: number }
  /** `to`: where the row ends up, counted once it's taken out. */
  | { kind: "moveRow"; from: number; to: number }
  | { kind: "moveColumn"; from: number; to: number };

const moved = <T>(list: T[], from: number, to: number): T[] => {
  const out = [...list];
  const [it] = out.splice(from, 1);
  out.splice(to, 0, it);
  return out;
};

/** Whether the change can be made to a table this size: the limits, and at least one row and one column left. */
export function canChange(rows: number, cols: number, c: TableChange): boolean {
  switch (c.kind) {
    case "addRow":
      return rows < TABLE_ROWS && c.at >= 0 && c.at <= rows;
    case "addColumn":
      return cols < TABLE_COLS && c.at >= 0 && c.at <= cols;
    case "removeRow":
      return rows > 1 && c.at >= 0 && c.at < rows;
    case "removeColumn":
      return cols > 1 && c.at >= 0 && c.at < cols;
    case "moveRow":
      return c.from !== c.to && c.from >= 0 && c.from < rows && c.to >= 0 && c.to < rows;
    case "moveColumn":
      return c.from !== c.to && c.from >= 0 && c.from < cols && c.to >= 0 && c.to < cols;
  }
}

/** The table's cells after the change. A change it can't take leaves them as they are (the same array). */
export function changeCells(cells: string[][], c: TableChange): string[][] {
  const cols = Math.max(1, ...cells.map((r) => r.length));
  if (!canChange(cells.length, cols, c)) return cells;
  switch (c.kind) {
    case "addRow":
      return [...cells.slice(0, c.at), Array(cols).fill(""), ...cells.slice(c.at)];
    case "addColumn":
      return cells.map((r) => [...r.slice(0, c.at), "", ...r.slice(c.at)]);
    case "removeRow":
      return cells.filter((_, i) => i !== c.at);
    case "removeColumn":
      return cells.map((r) => r.filter((_, j) => j !== c.at));
    case "moveRow":
      return moved(cells, c.from, c.to);
    case "moveColumn":
      return cells.map((r) => moved(r, c.from, c.to));
  }
}

/**
 * Another language's words for the table after the same change. They go by position and may stop short (a cell not
 * translated shows the default's words), so they're first made as big as the table, a missing cell taking the words it
 * showed: what each language shows is the same before and after, only moved.
 */
export function changeWords(words: string[][], table: string[][], c: TableChange): string[][] {
  const full = table.map((r, i) => r.map((cell, j) => words[i]?.[j] ?? cell));
  return changeCells(full, c);
}
