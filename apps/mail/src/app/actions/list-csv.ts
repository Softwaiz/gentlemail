"use server";

import { waitUntil } from 'cloudflare:workers';
import { serverAction, serverQuery } from 'rwsdk/worker';
import { campaignsOnly, fail, ok, type ActionResult } from './guards';
import { CSV_BATCH, CSV_MAX_BYTES, type CsvMapping, type CsvRow, type CsvResult } from '@/lib/lists/csv';
import { readFieldValues, saveSubscribers, emitMemberEvents, type ListField, type SubscriberInput } from '@/lib/lists';
import { ListQuery } from '@/data/lists/query';
import { isEmail } from '@/lib/util';
import { isLocale } from '@/lib/i18n';
import { t } from '@lingui/core/macro';

type CsvResponse = ActionResult<CsvResult[]> | { ok: false; error: string; code: 'mapping_changed'; fields: ListField[] };

async function process(listId: string, rows: CsvRow[], mapping: CsvMapping, preview: boolean): Promise<CsvResponse> {
  if (!(await ListQuery.get(listId))) return fail(t({ id: 'lists.list_gone', message: 'This list no longer exists.' }));
  // Data fields (PRD 37) are written through the API only: no column can be imported into one.
  const fields = (await ListQuery.fields(listId)).filter((f) => f.type !== 'data');
  const allowed = new Set(['', 'email', 'first_name', 'last_name', 'language', ...fields.map((f) => `field:${f.key}`)]);
  if (!Array.isArray(mapping)) return fail(t({ id: 'csv.invalid_mapping', message: 'Choose each column once, including one email column, then preview again.' }));
  if (mapping.some((m) => typeof m === 'string' && m.startsWith('field:') && !allowed.has(m))) {
    return { ok: false, code: 'mapping_changed', fields,
      error: t({ id: 'csv.fields_changed', message: "This list's fields changed. Review the column mapping and preview again. Completed batches stay saved." }) };
  }
  const mapped = mapping.filter(Boolean);
  if (!Array.isArray(mapping) || mapping.length > 100 || mapping.filter((m) => m === 'email').length !== 1 ||
      new Set(mapped).size !== mapped.length || mapping.some((m) => !allowed.has(m)) || !Array.isArray(rows) || rows.length > CSV_BATCH || !rows.length ||
      rows.some((r) => !r || !Number.isInteger(r.row) || r.row < 1 || !Array.isArray(r.values) || r.values.length !== mapping.length || r.values.some((v) => typeof v !== 'string' || v.length > CSV_MAX_BYTES)) ||
      JSON.stringify(rows).length > 6 * CSV_MAX_BYTES) {
    return fail(t({ id: 'csv.invalid_mapping', message: 'Choose each column once, including one email column, then preview again.' }));
  }
  const results: CsvResult[] = [];
  const inputs: SubscriberInput[] = [];
  const indices: number[] = [];
  for (const row of rows) {
    const values = Object.fromEntries(mapping.flatMap((key, i) => key ? [[key, row.values[i].trim()]] : []));
    const email = values.email.toLowerCase();
    const result: CsvResult = { row: row.row, email, outcome: 'invalid_email' };
    results.push(result);
    if (!isEmail(email)) continue;
    const custom = Object.fromEntries(fields.filter((f) => `field:${f.key}` in values).map((f) => [f.key, values[`field:${f.key}`]]));
    const { values: fieldValues, invalid } = readFieldValues(fields, custom);
    if (invalid) { result.outcome = 'invalid_field'; result.field = invalid.label; continue; }
    const language = values.language?.toLowerCase().split(/[-_]/)[0];
    if (language && !isLocale(language)) { result.outcome = 'invalid_language'; continue; }
    indices.push(results.length - 1);
    inputs.push({ email, ...(values.first_name !== undefined && { firstName: values.first_name }), ...(values.last_name !== undefined && { lastName: values.last_name }), ...(values.language !== undefined && { language: language || null }), fields: fieldValues });
  }
  const saved = await saveSubscribers(listId, inputs, 'import', preview);
  for (let i = 0; i < saved.length; i++) results[indices[i]].outcome = saved[i].outcome;
  if (!preview) {
    const added = saved.filter((r) => r.outcome === 'added' && r.id).map((r) => r.id!);
    if (added.length) waitUntil(emitMemberEvents('subscriber.subscribed', listId, added).catch((e) => console.error('list webhook failed', e)));
  }
  return ok(undefined, { data: results });
}

export const previewCsv = serverQuery([campaignsOnly, async (listId: string, rows: CsvRow[], mapping: CsvMapping) => process(listId, rows, mapping, true)], { method: 'POST' });
/*
 * One batch of an import. A write made many times in a row, so a serverQuery (POST, same access check): an action
 * would draw the whole list page again after each of up to 100 batches. importDone() draws it once at the end.
 */
export const importCsv = serverQuery([campaignsOnly, async (listId: string, rows: CsvRow[], mapping: CsvMapping, consent: boolean) => {
  if (consent !== true) return fail(t({ id: 'csv.consent_needed', message: 'Confirm these people agreed to receive this list before importing.' }));
  return process(listId, rows, mapping, false);
}], { method: 'POST' });

/** Called once an import ends: as an action, it draws the list page again with its new counts and people. */
export const importDone = serverAction([campaignsOnly, async (): Promise<ActionResult> => ok()]);
