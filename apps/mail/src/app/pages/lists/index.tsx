import type { RequestInfo } from "rwsdk/worker";
import { Shell } from "@/app/components/shell";
import { missing } from "@/app/pages/errors";
import { ListQuery } from "@/data/lists/query";
import { SenderQuery } from "@/data/senders/query";
import { LOCALES, LOCALE_NAMES } from "@/lib/i18n";
import { type DataPreview, type FieldValue, type ListField, PAGE_SIZE, dataPreview, isStatus, parseFields, plainValue, previewOfHead } from "@/lib/lists";

/**
 * A person's values for this list's fields. Data fields (any JSON, up to a database row) go as a short preview:
 * the page holds fifty people at once.
 */
function memberFields(m: { fields: string; big?: string }, fields: ListField[]) {
  const all = parseFields(m.fields);
  // Read light: values too big to read for fifty people come as their start only.
  const big = (m.big ? parseFields(m.big) : {}) as Record<string, { bytes: number; head: string }>;
  const data: Record<string, DataPreview> = {};
  const plain: Record<string, FieldValue> = {};
  for (const f of fields) {
    if (Object.hasOwn(big, f.key)) data[f.key] = previewOfHead(big[f.key]);
    else if (!Object.hasOwn(all, f.key)) continue;
    // A Data field's value, and an object or a list left under a field that isn't Data: their preview only.
    else if (f.type === "data" || !plainValue(all[f.key])) data[f.key] = dataPreview(all[f.key]);
    else plain[f.key] = all[f.key];
  }
  return { fields: plain, data };
}
import { sendingProblem, senderOf } from "@/lib/lists/pages";
import { formatDate } from "@/lib/util";
import { publicUrl } from "@/lib/webhooks";
import { ListView, ListsView } from "./views";

const languages = () => LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }));

export async function ListsPage({ ctx }: RequestInfo) {
  const lists = await ListQuery.list();
  return (
    <Shell user={ctx.user!} folder="lists">
      <ListsView lists={lists.map((l) => ({ id: l.id, name: l.name, description: l.description, counts: l.counts }))} />
    </Shell>
  );
}

export async function ListPage(ri: RequestInfo) {
  const { ctx, params, request } = ri;
  const list = await ListQuery.get(params.id);
  if (!list) return missing(ri, "list");
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").slice(0, 200);
  const status = url.searchParams.get("status");
  const filter = isStatus(status) ? status : null;
  const [counts, fields, members, current, verified, problem] = await Promise.all([
    ListQuery.counts(list.id),
    ListQuery.fields(list.id),
    ListQuery.subscribers(list.id, { q, status: filter, page: Number(url.searchParams.get("page")) || 1, light: true }),
    senderOf(list),
    SenderQuery.verified(),
    sendingProblem(list),
  ]);
  const senderLabel = (s: { email: string; name: string }) => (s.name ? `${s.name} <${s.email}>` : s.email);
  return (
    <Shell user={ctx.user!} folder="lists">
      <ListView
        list={{ id: list.id, name: list.name, description: list.description, confirm: !!list.confirm }}
        counts={counts}
        fields={fields}
        members={members.rows.map((m) => ({
          id: m.id,
          email: m.email,
          firstName: m.first_name,
          lastName: m.last_name,
          language: m.language,
          ...memberFields(m, fields),
          status: m.status,
          source: m.source,
          date: formatDate(m.joined_at ?? m.created_at),
        }))}
        total={members.total}
        page={members.page}
        pageSize={PAGE_SIZE}
        q={q}
        status={filter}
        languages={languages()}
        sender={{
          current: current ? { id: current.id, label: senderLabel(current) } : null,
          options: verified.map((s) => ({ value: s.id, label: senderLabel(s) })),
          canChoose: ctx.user!.role === "admin",
        }}
        first={url.searchParams.get("first") === "1"}
        subscribe={{ url: `${publicUrl() || url.origin}/l/${list.id}`, problem }}
      />
    </Shell>
  );
}
