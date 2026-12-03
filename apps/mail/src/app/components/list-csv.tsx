"use client";

import { useEffect, useRef, useState, useTransition } from 'react';
import { previewCsv, importCsv, importDone } from '@/app/actions/list-csv';
import { type ListField } from '@/lib/lists';
import { CSV_MAX_BYTES, CSV_BATCH, CsvParseError, csvRecord, parseCsv, deduplicateRows, type ParsedCsv, type CsvMapping, type CsvResult, type CsvRow } from '@/lib/list-csv';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Field, Section } from './section';
import { FormError } from './action-form';
import { plural, t } from '@lingui/core/macro';

export type CsvState = {
  parsed?: ParsedCsv; mapping: CsvMapping; results: CsvResult[]; phase: 'mapping' | 'preview' | 'importing' | 'done';
  busy: boolean; consent: boolean; completed: number; total: number; error: string | null;
};
export const csvOutcome = (outcome: CsvResult['outcome']) => ({
  added: t({ id: 'csv.added', message: 'New subscription' }),
  updated: t({ id: 'csv.updated', message: 'Update details' }),
  left: t({ id: 'csv.left', message: 'Update details; stays off the list' }),
  erased: t({ id: 'csv.erased', message: 'Skip: erased address' }),
  invalid_email: t({ id: 'csv.invalid_email', message: 'Skip: invalid email' }),
  invalid_field: t({ id: 'csv.invalid_field', message: 'Skip: invalid field' }),
  invalid_language: t({ id: 'csv.invalid_language', message: 'Skip: language must be en or fr' }),
  duplicate: t({ id: 'csv.duplicate', message: 'Skip: duplicate address' }),
})[outcome];
/** Only errors deliberately produced by validation/server replies may be shown verbatim. */
class CsvFeedback extends Error {}
export const csvRetryError = () => t({ id: 'csv.connection_retry', message: 'Connection interrupted. Completed batches are kept. Retry the remaining rows.' });
const failure = () => t({ id: 'common.failed_connection_generic', message: 'Something went wrong. Check your connection and try again.' });

/** Props-only screen so every stage can be inspected without a database or server functions. */
export function CsvImportView({ state, fields, delimiter, onFile, onDelimiter, onMapping, onPreview, onConsent, onImport, onReset, onReviewMapping }: {
  state: CsvState; fields: ListField[]; delimiter: ',' | ';'; onFile: (file: File) => void; onDelimiter: (d: ',' | ';') => void;
  onMapping: (mapping: CsvMapping) => void; onPreview: () => void; onConsent: (value: boolean) => void; onImport: () => void; onReset: () => void; onReviewMapping: () => void;
}) {
  const { parsed, mapping, results, phase, busy, consent, completed, total, error } = state;
  const options = [
    ['', t({ id: 'csv.ignore', message: 'Ignore column' })], ['email', t({ id: 'lists.email', message: 'Email' })],
    ['first_name', t({ id: 'lists.first_name', message: 'First name' })], ['last_name', t({ id: 'lists.last_name', message: 'Last name' })],
    ['language', t({ id: 'lists.language', message: 'Language' })], ...fields.map((f) => [`field:${f.key}`, f.label]),
  ];
  const counts = new Map<CsvResult['outcome'], number>();
  for (const row of results) counts.set(row.outcome, (counts.get(row.outcome) ?? 0) + 1);
  return <Section title={t({ id: 'csv.import', message: 'Import CSV' })} description={t({ id: 'csv.help', message: 'Upload up to 10,000 people (5 MiB), map the columns, then review before importing. Nothing is saved until you confirm.' })}>
    <div className="grid gap-4">
      <FormError error={error} />
      {phase === 'mapping' && <>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t({ id: 'csv.file', message: 'CSV file' })}>
            <Input type="file" accept=".csv,text/csv" disabled={busy} onChange={(e) => { const file = e.target.files?.[0]; if (file) onFile(file); }} />
          </Field>
          <Field label={t({ id: 'csv.delimiter', message: 'Separator' })}>
            <select className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={delimiter} disabled={busy} onChange={(e) => onDelimiter(e.target.value as ',' | ';')}>
              <option value=",">{t({ id: 'csv.comma', message: 'Comma (,)' })}</option>
              <option value=";">{t({ id: 'csv.semicolon', message: 'Semicolon (;)' })}</option>
            </select>
          </Field>
        </div>
        {parsed && <div className="grid gap-3 sm:grid-cols-2">
          {parsed.headers.map((header, i) => <Field key={i} label={`${i + 1}. ${header}`} hint={parsed.rows[0]?.values[i]}>
            <select className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={mapping[i] ?? ''} disabled={busy} onChange={(e) => onMapping(mapping.map((v, j) => j === i ? e.target.value : v))}>
              {options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </Field>)}
        </div>}
        {parsed && <Button className="justify-self-start" disabled={busy} onClick={onPreview}>{busy ? t({ id: 'csv.checking', message: 'Checking rows…' }) : t({ id: 'csv.preview', message: 'Preview import' })}</Button>}
      </>}
      {phase !== 'mapping' && <>
        <p className="text-sm text-muted-foreground">{t({ id: 'csv.kept_off', message: 'Unsubscribed and bounced people stay off the list, even when their details are updated. Erased addresses are skipped.' })}</p>
        <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm" aria-label={t({ id: 'csv.summary', message: 'Import summary' })}>
          {[...counts].map(([outcome, count]) => <li key={outcome}><strong className="tabular-nums">{count}</strong> {csvOutcome(outcome)}</li>)}
        </ul>
        {(phase === 'preview' || phase === 'importing') && <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1" checked={consent} disabled={busy} onChange={(e) => onConsent(e.target.checked)} />{t({ id: 'csv.consent', message: 'These people agreed to receive this list.' })}</label>}
        {(phase === 'importing' || phase === 'done') && <div role="status" className="grid gap-2 text-sm">
          <span>{t({ id: 'csv.progress', message: plural(total, { one: `${completed} of # row processed.`, other: `${completed} of # rows processed.` }) })}</span>
          <progress className="h-2 w-full accent-violet" value={completed} max={Math.max(total, 1)} />
          {phase === 'done' && <p>{t({ id: 'csv.done', message: 'Import finished. These are the actual results; statuses may have changed since preview.' })}</p>}
        </div>}
        <div className="flex flex-wrap gap-2">
          {phase !== 'done' && <Button disabled={busy || !consent || !total} onClick={onImport}>{busy ? t({ id: 'csv.running', message: 'Importing…' }) : phase === 'importing' ? t({ id: 'csv.retry', message: 'Retry remaining rows' }) : t({ id: 'csv.start', message: 'Import subscribers' })}</Button>}
          <Button variant="outline" disabled={busy} onClick={() => {
            const csv = '\uFEFF' + csvRecord(['row', 'email', 'result', 'field']) + results.map((r) => csvRecord([r.row, r.email, csvOutcome(r.outcome), r.field])).join('');
            const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
            const link = document.createElement('a'); link.href = url; link.download = 'import-results.csv'; link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}>{t({ id: 'csv.report', message: 'Download row results' })}</Button>
          {phase !== 'done' && <Button variant="outline" disabled={busy} onClick={onReviewMapping}>{t({ id: 'csv.review_mapping', message: 'Review column mapping' })}</Button>}
          <Button variant="outline" disabled={busy} onClick={onReset}>{t({ id: 'csv.reset', message: 'Choose another file' })}</Button>
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer">{t({ id: 'csv.details', message: 'Row details (first 100)' })}</summary>
          <div className="mt-3 max-h-80 overflow-auto"><table className="w-full text-left text-xs"><thead><tr>
            <th className="p-2">{t({ id: 'csv.row', message: 'Row' })}</th><th className="p-2">{t({ id: 'lists.email', message: 'Email' })}</th><th className="p-2">{t({ id: 'csv.result', message: 'Result' })}</th>
          </tr></thead><tbody>{results.slice(0, 100).map((r) => <tr key={r.row} className="border-t"><td className="p-2">{r.row}</td><td className="max-w-48 truncate p-2">{r.email}</td><td className="p-2">{csvOutcome(r.outcome)}{r.field && ` (${r.field})`}</td></tr>)}</tbody></table></div>
        </details>
      </>}
    </div>
  </Section>;
}

function batches(rows: CsvRow[]) {
  const out: CsvRow[][] = []; let batch: CsvRow[] = [], bytes = 0;
  for (const row of rows) {
    const size = JSON.stringify(row).length;
    if (batch.length && (batch.length === CSV_BATCH || bytes + size > 250_000)) { out.push(batch); batch = []; bytes = 0; }
    batch.push(row); bytes += size;
  }
  if (batch.length) out.push(batch);
  return out;
}
const initial = (): CsvState => ({ mapping: [], results: [], phase: 'mapping', busy: false, consent: false, completed: 0, total: 0, error: null });

/** What's wrong with a file that can't be read, and where, so it can be fixed. */
function parseProblem(e: unknown) {
  const row = e instanceof CsvParseError ? e.row : undefined;
  switch (e instanceof CsvParseError ? e.kind : null) {
    case 'limit':
      return t({ id: 'csv.too_big', message: 'This CSV is too big: at most 10,000 rows and 5 MiB. Split it into several files.' });
    case 'empty':
      return t({ id: 'csv.empty', message: 'This CSV has no rows under its header row.' });
    case 'columns':
      return row
        ? t({ id: 'csv.columns_row', message: `Row ${row} doesn't have as many cells as the header row. Check the separator, and quotes around cells that contain it.` })
        : t({ id: 'csv.columns', message: 'This CSV has more than 100 columns.' });
    case 'syntax':
      return t({ id: 'csv.quotes_row', message: `Row ${row} has a quote that isn't closed, or one in the middle of a cell. Put quotes around the whole cell, and double the quotes inside it.` });
    case 'version':
      return t({ id: 'csv.version_row', message: `Row ${row}: leave the _gentlemail_csv column as escaped-v1, or empty on rows you added.` });
    default:
      return t({ id: 'csv.parse_error', message: 'Could not read this CSV. Use UTF-8, the correct separator, matching columns and closed quotes; maximum 100 columns, 10,000 rows and 5 MiB.' });
  }
}

export function CsvImport({ listId, fields }: { listId: string; fields: ListField[] }) {
  const [state, setState] = useState<CsvState>(initial);
  const [availableFields, setAvailableFields] = useState(fields);
  // A field added on the page after it loaded can be mapped too.
  useEffect(() => setAvailableFields(fields), [fields]);
  const [delimiter, setDelimiter] = useState<',' | ';'>(',');
  const [pending, start] = useTransition();
  const text = useRef('');
  const accepted = useRef<CsvRow[][]>([]);
  const next = useRef(0);
  const actual = useRef<CsvResult[]>([]);
  const lock = useRef(false);
  const parse = (contents: string, d: ',' | ';') => {
    try {
      const parsed = parseCsv(contents, d);
      const keys = new Set(['email', 'first_name', 'last_name', 'language', ...availableFields.map((f) => f.key)]);
      const used = new Set<string>();
      const mapping = parsed.headers.map((h) => {
        const key = h.trim().toLowerCase().replaceAll(' ', '_');
        if (!keys.has(key) || used.has(key)) return '';
        used.add(key); return availableFields.some((f) => f.key === key) ? `field:${key}` : key;
      });
      setState({ ...initial(), parsed, mapping });
    } catch (e) {
      setState({ ...initial(), error: parseProblem(e) });
    }
  };
  const work = (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    start(async () => {
      setState((s) => ({ ...s, busy: true, error: null }));
      try { await fn(); } catch (e) { setState((s) => ({ ...s, error: e instanceof CsvFeedback ? e.message : s.phase === 'importing' ? csvRetryError() : failure() })); }
      finally { lock.current = false; setState((s) => ({ ...s, busy: false })); }
    });
  };
  const serverFailure = (result: Awaited<ReturnType<typeof previewCsv>>): never => {
    if (result && !result.ok) {
      if ('code' in result && result.code === 'mapping_changed') setAvailableFields(result.fields);
      throw new CsvFeedback(result.error);
    }
    throw new CsvFeedback(failure());
  };
  const check = async (rows: CsvRow[], mapping: CsvMapping) => {
    const results: CsvResult[] = [];
    for (const batch of batches(rows)) {
      const result = await previewCsv(listId, batch, mapping);
      if (!result?.ok || !result.data) return serverFailure(result);
      results.push(...result.data);
    }
    return results;
  };
  return <CsvImportView state={{ ...state, busy: state.busy || pending }} fields={availableFields} delimiter={delimiter}
    onFile={(file) => work(async () => {
      text.current = '';
      setState({ ...initial(), busy: true });
      if (file.size > CSV_MAX_BYTES) throw new CsvFeedback(t({ id: 'csv.file_limit', message: 'Choose a CSV file no larger than 5 MiB.' }));
      try { text.current = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); } catch { throw new CsvFeedback(t({ id: 'csv.encoding', message: 'Save the CSV as UTF-8, then upload it again.' })); }
      parse(text.current, delimiter);
    })}
    onDelimiter={(d) => { setDelimiter(d); if (text.current) parse(text.current, d); }}
    onMapping={(mapping) => setState((s) => ({ ...s, mapping, error: null }))}
    onPreview={() => work(async () => {
      if (!state.parsed) return;
      const first = await check(state.parsed.rows, state.mapping);
      const valid = new Set(first.filter((r) => ['added', 'updated', 'left', 'erased'].includes(r.outcome)).map((r) => r.row));
      const rows = deduplicateRows(state.parsed.rows, state.mapping, (r) => valid.has(r.row));
      const kept = new Set(rows.map((r) => r.row));
      const unique = await check(rows, state.mapping);
      const results = [...unique, ...first.filter((r) => !kept.has(r.row)).map((r): CsvResult => ({ ...r, outcome: 'duplicate' }))].sort((a, b) => a.row - b.row);
      const usable = new Set(unique.filter((r) => ['added', 'updated', 'left'].includes(r.outcome)).map((r) => r.row));
      const acceptedRows = rows.filter((r) => usable.has(r.row));
      accepted.current = batches(acceptedRows); next.current = 0; actual.current = results.filter((r) => !usable.has(r.row));
      setState((s) => ({ ...s, phase: 'preview', results, total: acceptedRows.length, completed: 0, consent: false }));
    })}
    onConsent={(consent) => setState((s) => ({ ...s, consent }))}
    onImport={() => work(async () => {
      setState((s) => ({ ...s, phase: 'importing' }));
      while (next.current < accepted.current.length) {
        const batch = accepted.current[next.current];
        const result = await importCsv(listId, batch, state.mapping, state.consent);
        if (!result?.ok || !result.data) return serverFailure(result);
        actual.current.push(...result.data); next.current++;
        const completed = accepted.current.slice(0, next.current).reduce((n, b) => n + b.length, 0);
        setState((s) => ({ ...s, completed, results: [...actual.current].sort((a, b) => a.row - b.row) }));
      }
      setState((s) => ({ ...s, phase: 'done' }));
      await importDone().catch(() => undefined); // the page's counts and people; the import itself is done
    })}
    onReviewMapping={() => {
      accepted.current = []; next.current = 0; actual.current = [];
      setState((s) => ({ ...s, phase: 'mapping', results: [], consent: false, completed: 0, total: 0, error: null,
        mapping: s.mapping.map((m) => m.startsWith('field:') && !availableFields.some((f) => `field:${f.key}` === m) ? '' : m) }));
    }}
    onReset={() => { text.current = ''; accepted.current = []; actual.current = []; next.current = 0; setState(initial()); }}
  />;
}
