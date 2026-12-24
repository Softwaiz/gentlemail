"use client";

import { useEffect, useRef, useState, useTransition } from 'react';
import { previewCsv, importCsv, importDone } from '@/app/actions/list-csv';
import { type ListField } from '@/lib/lists';
import { CSV_MAX_BYTES, CSV_BATCH, CsvParseError, csvRecord, parseCsv, deduplicateRows, type ParsedCsv, type CsvMapping, type CsvResult, type CsvRow } from '@/lib/lists/csv';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, Check, Download, Upload } from 'lucide-react';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '../ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import { Field } from '../section';
import { FormError } from '../action-form';
import { cn } from '@/lib/utils';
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

type Step = 'file' | 'columns' | 'review';
const IGNORE = '__ignore';

/** The import results as a CSV the person can keep: one line per row of their file. */
function downloadResults(results: CsvResult[]) {
  const csv = '﻿' + csvRecord(['row', 'email', 'result', 'field']) + results.map((r) => csvRecord([r.row, r.email, csvOutcome(r.outcome), r.field])).join('');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a'); link.href = url; link.download = 'import-results.csv'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The whole import in one dialog, a step at a time: choose the file, say what each column is, review and import.
 * Props-only, so every step can be looked at in stories without a database or server functions. While a batch is
 * being checked or saved the dialog can't be closed; closing it otherwise drops the file and starts again next time.
 */
export function CsvImportView({ open, onOpenChange, trigger, state, fields, delimiter, onFile, onDelimiter, onMapping, onPreview, onConsent, onImport, onReset, onReviewMapping }: {
  open: boolean; onOpenChange: (open: boolean) => void; trigger?: React.ReactNode;
  state: CsvState; fields: ListField[]; delimiter: ',' | ';'; onFile: (file: File) => void; onDelimiter: (d: ',' | ';') => void;
  onMapping: (mapping: CsvMapping) => void; onPreview: () => void; onConsent: (value: boolean) => void; onImport: () => void; onReset: () => void; onReviewMapping: () => void;
}) {
  const { parsed, mapping, results, phase, busy, consent, completed, total, error } = state;
  const reduce = useReducedMotion();
  const [dragging, setDragging] = useState(false);
  const step: Step = !parsed ? 'file' : phase === 'mapping' ? 'columns' : 'review';
  const steps: [Step, string][] = [
    ['file', t({ id: 'csv.step_file', message: 'File' })],
    ['columns', t({ id: 'csv.step_columns', message: 'Columns' })],
    ['review', t({ id: 'csv.step_review', message: 'Review and import' })],
  ];
  const options = [
    [IGNORE, t({ id: 'csv.ignore', message: 'Ignore column' })], ['email', t({ id: 'lists.email', message: 'Email' })],
    ['first_name', t({ id: 'lists.first_name', message: 'First name' })], ['last_name', t({ id: 'lists.last_name', message: 'Last name' })],
    ['language', t({ id: 'lists.language', message: 'Language' })], ...fields.map((f) => [`field:${f.key}`, f.label]),
  ];
  const counts = new Map<CsvResult['outcome'], number>();
  for (const row of results) counts.set(row.outcome, (counts.get(row.outcome) ?? 0) + 1);
  const locked = busy;
  const pick = (file: File | undefined) => { if (file && !busy) onFile(file); };

  return <Dialog open={open} onOpenChange={(o) => { if (!locked) onOpenChange(o); }}>
    {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
    <DialogContent showCloseButton={!locked} className="flex max-h-[min(90dvh,48rem)] flex-col gap-0 p-0 sm:max-w-2xl"
      onEscapeKeyDown={(e) => locked && e.preventDefault()} onInteractOutside={(e) => locked && e.preventDefault()}>
      <DialogHeader className="gap-3 border-b p-6 pb-4">
        <DialogTitle>{t({ id: 'csv.import', message: 'Import CSV' })}</DialogTitle>
        <DialogDescription>{t({ id: 'csv.help', message: 'Upload up to 10,000 people (5 MiB), map the columns, then review before importing. Nothing is saved until you confirm.' })}</DialogDescription>
        <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" aria-label={t({ id: 'csv.steps', message: 'Steps' })}>
          {steps.map(([key, label], i) => {
            const at = steps.findIndex(([k]) => k === step);
            return <li key={key} className="flex items-center gap-2" aria-current={key === step ? 'step' : undefined}>
              {i > 0 && <span aria-hidden className="h-px w-4 bg-border" />}
              <span className={cn('grid size-5 place-items-center rounded-full border text-[11px] tabular-nums transition-colors',
                i < at && 'border-primary bg-primary text-primary-foreground', i === at && 'border-primary text-foreground', i > at && 'text-muted-foreground')}>
                {i < at ? <Check className="size-3" /> : i + 1}
              </span>
              <span className={cn(i === at ? 'font-medium text-foreground' : 'text-muted-foreground')}>{label}</span>
            </li>;
          })}
        </ol>
      </DialogHeader>

      <MotionConfig reducedMotion="user">
        <div className="min-h-0 flex-1 overflow-y-auto p-6">
          <FormError error={error} />
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={step} className="grid gap-4"
              initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }}
              transition={{ duration: reduce ? 0 : 0.18, ease: 'easeOut' }}>
              {step === 'file' && <>
                <label
                  className={cn('flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed px-6 py-10 text-center text-sm transition-colors hover:border-primary/60 hover:bg-accent/40 has-[input:focus-visible]:border-primary has-[input:focus-visible]:ring-[3px] has-[input:focus-visible]:ring-ring/50',
                    dragging && 'border-primary bg-accent/60', busy && 'pointer-events-none opacity-60')}
                  onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
                  onDrop={(e) => { e.preventDefault(); setDragging(false); pick(e.dataTransfer.files?.[0]); }}>
                  <Upload className="size-6 text-muted-foreground" />
                  <span className="font-medium">{busy ? t({ id: 'csv.reading', message: 'Reading the file…' }) : t({ id: 'csv.drop', message: 'Choose a CSV file, or drop it here' })}</span>
                  <span className="text-xs text-muted-foreground">{t({ id: 'csv.drop_hint', message: 'UTF-8, with a header row. A file exported from a list works as it is.' })}</span>
                  <input type="file" accept=".csv,text/csv" className="sr-only" disabled={busy} aria-label={t({ id: 'csv.file', message: 'CSV file' })}
                    onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
                </label>
                <Field label={t({ id: 'csv.delimiter', message: 'Separator' })}>
                  <Select value={delimiter} disabled={busy} onValueChange={(v) => onDelimiter(v as ',' | ';')}>
                    <SelectTrigger className="w-full sm:w-56"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value=",">{t({ id: 'csv.comma', message: 'Comma (,)' })}</SelectItem>
                      <SelectItem value=";">{t({ id: 'csv.semicolon', message: 'Semicolon (;)' })}</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              </>}

              {step === 'columns' && parsed && <>
                <p className="text-sm text-muted-foreground">{t({ id: 'csv.columns_help', message: 'Say what each column of your file is. One of them must be the email; the others can be ignored.' })}</p>
                <div className="overflow-x-auto rounded-md border">
                  <Table>
                    <TableHeader><TableRow>
                      <TableHead>{t({ id: 'csv.your_column', message: 'Column in your file' })}</TableHead>
                      <TableHead>{t({ id: 'csv.example', message: 'First row' })}</TableHead>
                      <TableHead className="w-52">{t({ id: 'csv.saved_as', message: 'Saved as' })}</TableHead>
                    </TableRow></TableHeader>
                    <TableBody>
                      {parsed.headers.map((header, i) => <TableRow key={i}>
                        <TableCell className="font-medium">{header || t({ id: 'csv.column_n', message: `Column ${i + 1}` })}</TableCell>
                        <TableCell className="max-w-48 truncate text-muted-foreground">{parsed.rows[0]?.values[i]}</TableCell>
                        <TableCell>
                          <Select value={mapping[i] || IGNORE} disabled={busy} onValueChange={(v) => onMapping(mapping.map((m, j) => j === i ? (v === IGNORE ? '' : v) : m))}>
                            <SelectTrigger className="w-full" aria-label={t({ id: 'csv.saved_as_for', message: `Saved as, for ${header}` })}><SelectValue /></SelectTrigger>
                            <SelectContent>{options.map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent>
                          </Select>
                        </TableCell>
                      </TableRow>)}
                    </TableBody>
                  </Table>
                </div>
              </>}

              {step === 'review' && <>
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label={t({ id: 'csv.summary', message: 'Import summary' })}>
                  {[...counts].map(([outcome, count]) => <li key={outcome} className="rounded-md border px-3 py-2">
                    <div className="text-lg font-semibold tabular-nums">{count}</div>
                    <div className="text-xs text-muted-foreground">{csvOutcome(outcome)}</div>
                  </li>)}
                </ul>
                <p className="text-sm text-muted-foreground">{t({ id: 'csv.kept_off', message: 'Unsubscribed and bounced people stay off the list, even when their details are updated. Erased addresses are skipped.' })}</p>
                {/* The table's own container is the scroll box (it already scrolls sideways), so its header can stay in place. */}
                <div className="overflow-hidden rounded-md border [&>[data-slot=table-container]]:max-h-64">
                  <Table>
                    <TableHeader className="sticky top-0 bg-background"><TableRow>
                      <TableHead className="w-16">{t({ id: 'csv.row', message: 'Row' })}</TableHead>
                      <TableHead>{t({ id: 'lists.email', message: 'Email' })}</TableHead>
                      <TableHead>{t({ id: 'csv.result', message: 'Result' })}</TableHead>
                    </TableRow></TableHeader>
                    <TableBody>
                      {results.slice(0, 100).map((r) => <TableRow key={r.row}>
                        <TableCell className="tabular-nums text-muted-foreground">{r.row}</TableCell>
                        <TableCell className="max-w-56 truncate">{r.email}</TableCell>
                        <TableCell className={cn(r.outcome !== 'added' && r.outcome !== 'updated' && 'text-muted-foreground')}>{csvOutcome(r.outcome)}{r.field && ` (${r.field})`}</TableCell>
                      </TableRow>)}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>{results.length > 100 && t({ id: 'csv.first_100', message: 'The first 100 rows. Download the results for all of them.' })}</span>
                  <Button variant="link" size="sm" className="h-auto p-0" disabled={busy} onClick={() => downloadResults(results)}><Download />{t({ id: 'csv.report', message: 'Download row results' })}</Button>
                </div>
                {(phase === 'importing' || phase === 'done') && <div role="status" className="grid gap-2 text-sm">
                  <span>{t({ id: 'csv.progress', message: plural(total, { one: `${completed} of # row processed.`, other: `${completed} of # rows processed.` }) })}</span>
                  <div className="h-2 overflow-hidden rounded-full bg-muted">
                    <motion.div className="h-full rounded-full bg-primary" initial={false}
                      animate={{ width: `${(completed / Math.max(total, 1)) * 100}%` }} transition={{ duration: reduce ? 0 : 0.3, ease: 'easeOut' }} />
                  </div>
                  {phase === 'done' && <p>{t({ id: 'csv.done', message: 'Import finished. These are the actual results; statuses may have changed since preview.' })}</p>}
                </div>}
                {phase === 'preview' && <label className="flex items-start gap-3 rounded-md border p-3 text-sm">
                  <Checkbox className="mt-0.5" checked={consent} disabled={busy} onCheckedChange={(v) => onConsent(v === true)} />
                  <span>{t({ id: 'csv.consent', message: 'These people agreed to receive this list.' })}</span>
                </label>}
              </>}
            </motion.div>
          </AnimatePresence>
        </div>
      </MotionConfig>

      <DialogFooter className="static m-0 flex-row flex-wrap items-center justify-between gap-2 border-t p-4 sm:justify-between">
        <div>
          {step === 'columns' && <Button variant="ghost" disabled={busy} onClick={onReset}><ArrowLeft />{t({ id: 'csv.another_file', message: 'Another file' })}</Button>}
          {step === 'review' && phase === 'preview' && <Button variant="ghost" disabled={busy} onClick={onReviewMapping}><ArrowLeft />{t({ id: 'csv.back_columns', message: 'Columns' })}</Button>}
        </div>
        <div className="flex gap-2">
          {phase !== 'done' && <Button variant="outline" disabled={locked} onClick={() => onOpenChange(false)}>{t({ id: 'common.cancel', message: 'Cancel' })}</Button>}
          {step === 'columns' && <Button disabled={busy} onClick={onPreview}>{busy ? t({ id: 'csv.checking', message: 'Checking rows…' }) : t({ id: 'csv.preview', message: 'Preview import' })}</Button>}
          {step === 'review' && phase !== 'done' && <Button disabled={busy || !consent || !total} onClick={onImport}>
            {busy ? t({ id: 'csv.running', message: 'Importing…' }) : phase === 'importing' ? t({ id: 'csv.retry', message: 'Retry remaining rows' })
              : t({ id: 'csv.start_n', message: plural(total, { one: 'Import # person', other: 'Import # people' }) })}
          </Button>}
          {phase === 'done' && <Button onClick={() => onOpenChange(false)}>{t({ id: 'csv.close', message: 'Done' })}</Button>}
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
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

/** Opened by its `trigger`, or by whatever holds `open` (a menu item). */
export function CsvImport({ listId, fields, trigger, open: openProp, onOpenChange }: {
  listId: string; fields: ListField[]; trigger?: React.ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void;
}) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (o: boolean) => { setOpenState(o); onOpenChange?.(o); };
  const [state, setState] = useState<CsvState>(initial);
  // Data fields (PRD 37) are written through the API only: no column goes into one.
  const importable = (all: ListField[]) => all.filter((f) => f.type !== 'data');
  const [availableFields, setAvailableFields] = useState(() => importable(fields));
  // A field added on the page after it loaded can be mapped too.
  useEffect(() => setAvailableFields(importable(fields)), [fields]);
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
  const reset = () => { text.current = ''; accepted.current = []; actual.current = []; next.current = 0; setState(initial()); };
  return <CsvImportView open={open} trigger={trigger} state={{ ...state, busy: state.busy || pending }} fields={availableFields} delimiter={delimiter}
    // Closing drops the file: opening again starts from the first step.
    onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}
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
    onReset={reset}
  />;
}
