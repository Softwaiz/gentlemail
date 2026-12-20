/** CSV parsing/mapping shared by the browser and the server. No request state or database access. */
export const CSV_MAX_BYTES = 5 * 1024 * 1024;
export const CSV_MAX_ROWS = 10_000;
export const CSV_BATCH = 100;
/** Identifies reversible formula escaping without changing arbitrary third-party CSV uploads. */
export const CSV_EXPORT_MARKER = '_gentlemail_csv';
export const CSV_EXPORT_VERSION = 'escaped-v1';
export type CsvRow = { row: number; values: string[] };
export type CsvMapping = string[];
export type CsvResult = { row: number; email: string; outcome: 'added' | 'updated' | 'left' | 'erased' | 'invalid_email' | 'invalid_field' | 'invalid_language' | 'duplicate'; field?: string };
export type ParsedCsv = { headers: string[]; rows: CsvRow[] };

/** Why a file can't be read, and on which row (counted as in a spreadsheet, the header being row 1) when it's one. */
export class CsvParseError extends Error {
  readonly kind: 'limit' | 'columns' | 'syntax' | 'empty' | 'version';
  readonly row?: number;
  constructor(kind: CsvParseError['kind'], row?: number) {
    super(kind);
    this.kind = kind;
    this.row = row;
  }
}

export function parseCsv(text: string, delimiter: ',' | ';', maxBytes = CSV_MAX_BYTES): ParsedCsv {
  if (maxBytes < Infinity && new TextEncoder().encode(text).length > maxBytes) throw new CsvParseError('limit');
  text = text.replace(/^\uFEFF/, '');
  const records: CsvRow[] = [];
  let cells: string[] = [], value = '', quoted = false, closed = false, row = 1, line = 1;
  const cell = () => { cells.push(value); value = ''; closed = false; if (cells.length > 101) throw new CsvParseError('columns', row); };
  const record = () => {
    cell();
    if (cells.some((v) => v.trim())) records.push({ row, values: cells });
    cells = []; row = line + 1;
    if (records.length > CSV_MAX_ROWS + 1) throw new CsvParseError('limit');
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { value += '"'; i++; } else { quoted = false; closed = true; } }
      else { value += c; if (c === '\n') line++; }
    } else if (c === delimiter) cell();
    else if (c === '\r' || c === '\n') { record(); if (c === '\r' && text[i + 1] === '\n') i++; line++; row = line; }
    // A quoted cell may follow spaces after the separator ("a@x.test, \"Doe, J\""): they're dropped.
    else if (c === '"' && !value.trim() && !closed) { value = ''; quoted = true; }
    else if (closed && (c === ' ' || c === '\t')) continue; // spaces after a closing quote
    else { if (closed || c === '"') throw new CsvParseError('syntax', row); value += c; }
  }
  if (quoted) throw new CsvParseError('syntax', row);
  if (value || cells.length || closed) record();
  const header = records.shift();
  if (!header || !records.length) throw new CsvParseError('empty');
  const uneven = records.find((r) => r.values.length !== header.values.length);
  if (uneven) throw new CsvParseError('columns', uneven.row);
  const marker = header.values.indexOf(CSV_EXPORT_MARKER);
  if (marker >= 0) {
    if (header.values.lastIndexOf(CSV_EXPORT_MARKER) !== marker) throw new CsvParseError('version', header.row);
    // A row from GentleMail's export has the version; one added in a spreadsheet has the cell empty and is read as typed.
    const odd = records.find((r) => r.values[marker].trim() && r.values[marker] !== CSV_EXPORT_VERSION);
    if (odd) throw new CsvParseError('version', odd.row);
    header.values.splice(marker, 1);
    for (const record of records) {
      const escaped = record.values[marker] === CSV_EXPORT_VERSION;
      record.values.splice(marker, 1);
      if (escaped) record.values = record.values.map((v) => v.startsWith("'") ? v.slice(1) : v);
    }
  }
  if (header.values.length > 100) throw new CsvParseError('columns');
  return { headers: header.values, rows: records };
}

/** Formula-safe cells for spreadsheet programs, including leading whitespace and control characters. */
export function csvCell(value: unknown): string {
  let s = String(value ?? '');
  if (typeof value !== 'number' && (s.startsWith("'") || /^[\s\u0000-\u001f]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s))) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}
export const csvRecord = (cells: unknown[]) => cells.map(csvCell).join(',') + '\r\n';

/** Used after mapping, before preview. Keep the last syntactically valid row for an address. */
export function deduplicateRows(rows: CsvRow[], mapping: CsvMapping, valid: (row: CsvRow) => boolean) {
  const emailColumn = mapping.indexOf('email');
  const last = new Map<string, number>();
  for (const row of rows) if (valid(row)) last.set(row.values[emailColumn].trim().toLowerCase(), row.row);
  return rows.filter((row) => !valid(row) || last.get(row.values[emailColumn].trim().toLowerCase()) === row.row);
}
