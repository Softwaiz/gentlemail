import { env } from "cloudflare:workers";
import type { RequestInfo } from "rwsdk/worker";
import { Shell } from "@/app/components/shell";
import { missing } from "@/app/pages/errors";
import { ListQuery } from "@/data/lists/query";
import { LOCALES, LOCALE_NAMES } from "@/lib/i18n";
import { PAGE_SIZE, isStatus, parseFields } from "@/lib/lists";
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
    ListQuery.subscribers(list.id, { q, status: filter, page: Number(url.searchParams.get("page")) || 1 }),
    senderOf(list),
    env.DB.prepare("SELECT id, email, name FROM senders WHERE status = 'verified' ORDER BY email").all<{ id: string; email: string; name: string }>(),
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
          fields: parseFields(m.fields),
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
          options: verified.results.map((s) => ({ value: s.id, label: senderLabel(s) })),
          canChoose: ctx.user!.role === "admin",
        }}
        first={url.searchParams.get("first") === "1"}
        subscribe={{ url: `${publicUrl() || url.origin}/l/${list.id}`, problem }}
      />
    </Shell>
  );
}
