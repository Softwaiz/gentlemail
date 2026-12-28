import type { RequestInfo } from 'rwsdk/worker';
import { campaignsOnly } from '@/app/actions/guards';
import { ListQuery } from '@/data/lists/query';
import { parseFields, plainValue } from '@/lib/lists';
import { CSV_EXPORT_MARKER, CSV_EXPORT_VERSION, csvRecord } from '@/lib/lists/csv';

/** A download checks access itself as well as at the route; keyset reads bound memory use. */
export async function exportListCsv({ ctx, params, request }: RequestInfo) {
  const denied = campaignsOnly({ ctx });
  if (denied) return denied;
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  const list = await ListQuery.get(params.id);
  if (!list) return new Response('Not found', { status: 404 });
  // Data fields (PRD 37) stay out: any JSON, up to a database row each, written and read through the API.
  const fields = (await ListQuery.fields(list.id)).filter((f) => f.type !== 'data');
  let cursor = '', started = false;
  const encoder = new TextEncoder();
  const iso = (n: number | null) => n ? new Date(n).toISOString() : '';
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (!started) {
          started = true;
          controller.enqueue(encoder.encode('\uFEFF' + csvRecord(['email', 'first_name', 'last_name', 'language', ...fields.map((f) => f.key), 'status', 'source', 'joined_at', 'left_at', 'left_via', 'created_at', CSV_EXPORT_MARKER])));
          return;
        }
        const results = await ListQuery.subscribersAfter(list.id, cursor);
        if (!results.length) { controller.close(); return; }
        cursor = results.at(-1)!.id;
        controller.enqueue(encoder.encode(results.map((m) => {
          const values = parseFields(m.fields);
          return csvRecord([m.email, m.first_name, m.last_name, m.language, ...fields.map((f) => (plainValue(values[f.key]) ? values[f.key] : '')), m.status, m.source, iso(m.joined_at), iso(m.left_at), m.left_via, iso(m.created_at), CSV_EXPORT_VERSION]);
        }).join('')));
      } catch (error) { controller.error(error); }
    },
  });
  const filename = (list.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'list') + '.csv';
  return new Response(stream, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'private, no-store' } });
}
