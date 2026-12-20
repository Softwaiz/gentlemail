import { answer } from '../server';
import type { CsvMapping, CsvRow, CsvResult } from '../../../src/lib/lists/csv';

/** Made-up CSV outcomes so the browser workflow can be tried without a database. */
export const previewCsv = async (_list: string, rows: CsvRow[], mapping: CsvMapping) => answer({
  ok: true as const,
  data: rows.map((r): CsvResult => ({ row: r.row, email: r.values[mapping.indexOf('email')] ?? '', outcome: r.values[mapping.indexOf('email')]?.includes('@') ? 'added' : 'invalid_email' })),
});
export const importCsv = async (_list: string, rows: CsvRow[], mapping: CsvMapping, _consent: boolean) => previewCsv(_list, rows, mapping);
