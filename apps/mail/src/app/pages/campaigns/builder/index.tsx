import type { RequestInfo } from "rwsdk/worker";
import { BuilderPreview } from "@/app/components/campaigns/builder/demo";
import { CampaignBuilder } from "@/app/components/campaigns/builder/campaign";
import { missing } from "@/app/pages/errors";
import { isEditable } from "@/lib/campaigns";
import { type EmailDocument, type Words, parseDocument, parseWords } from "@/lib/campaigns/document";
import { fromLegacy } from "@/lib/campaigns/document/legacy";
import { cleanComposerHtml } from "@/lib/compose/html";
import { campaignFooter } from "@/lib/campaigns/footer";
import type { Footer, Person } from "@/lib/campaigns/render";
import { parseFields } from "@/lib/lists";
import { t } from "@lingui/core/macro";
import { CampaignQuery } from "@/data/campaigns/query";
import { ListQuery } from "@/data/lists/query";
import { SenderQuery } from "@/data/senders/query";
import { SettingQuery } from "@/data/settings/query";

/** How much of the sample people's fields the builder page carries, all of them together. */
const SAMPLE_FIELDS_BYTES = 2_000_000;

/**
 * The email builder's interface on a made-up newsletter (PRD 36, phase 2a), to try it before it's wired to campaigns.
 * Reads nothing and writes nothing; behind the Campaigns right like the rest of campaigns.
 */
export function BuilderPreviewPage() {
  return <BuilderPreview name={t({ id: "builder.sample_name", message: "December newsletter" })} back="/campaigns" />;
}

/**
 * A draft's design in the builder (PRD 36, phase 2b), behind the Campaigns right (the route checks). A campaign written
 * before the builder opens as blocks made from its message, header and button; nothing is saved until it's changed.
 * Once a campaign has started it can't be changed: its page shows what was sent.
 */
export async function CampaignDesignPage(ri: RequestInfo) {
  const c = await CampaignQuery.get(ri.params.id);
  if (!c) return missing(ri, "campaign");
  if (!isEditable(c.status)) return new Response(null, { status: 302, headers: { Location: `/campaigns/${encodeURIComponent(c.id)}` } });
  const [versions, chosen, fieldRows, settings, lists, saved, testSets] = await Promise.all([
    CampaignQuery.versions(c.id),
    CampaignQuery.listIds(c.id),
    ListQuery.allFields(),
    SettingQuery.campaignSettings(),
    ListQuery.list(),
    CampaignQuery.blocks(),
    CampaignQuery.testSets(c.id),
  ]);

  let document: EmailDocument;
  let words: Record<string, Words> = {};
  const unreadable: string[] = [];
  const parsed = c.document ? parseDocument(c.document) : null;
  if (parsed?.ok) {
    document = parsed.value;
    for (const v of versions) {
      if (v.language === c.default_language || !v.words) continue;
      const w = parseWords(v.words);
      if (w.ok) words[v.language] = w.value;
      else unreadable.push(v.language);
    }
  } else {
    // Text from before the builder (the API's included) was never cleaned as the builder's is: cleaned now, so markup
    // the builder doesn't write isn't shown as words.
    const cleaned = await Promise.all(versions.map(async (v) => ({ ...v, html: await cleanComposerHtml(v.html, { headings: true }) })));
    ({ document, words } = fromLegacy(c, cleaned));
    // Opened in the builder for the first time: in the brand, the look of the last design saved.
    document = { ...document, root: { props: await SettingQuery.campaignBrand() } };
  }

  // The canvas greets one of the people it goes to, else the person writing it.
  // Each of them can be picked, to see the email as they get it (its conditions and loops on their data).
  const some = await CampaignQuery.someRecipients(chosen, await CampaignQuery.conditions(c.id));
  // Their fields go to the browser with the page: only as many as fit in 2 MB together. Someone whose data doesn't
  // fit isn't offered, rather than shown without it.
  const fieldsOf = await ListQuery.fieldsWithin(some.map((r) => r.id), SAMPLE_FIELDS_BYTES);
  const people: Person[] = some.flatMap((r) => {
    const f = fieldsOf.get(r.id);
    return f === undefined ? [] : [{ email: r.email, first_name: r.first_name, last_name: r.last_name, language: r.language ?? undefined, fields: parseFields(f) }];
  });
  const user = ri.ctx.user!;
  const person: Person = people[0] ?? { email: user.email, first_name: user.name?.split(" ")[0] ?? "", last_name: "", fields: {} };
  const sender = c.sender_id ? await SenderQuery.get(c.sender_id) : null;
  const listName = lists.find((l) => chosen.includes(l.id))?.name ?? "";
  const footers: Record<string, Footer> = {};
  for (const v of versions)
    footers[v.language] = campaignFooter(v.language, { listName, senderName: sender?.name || sender?.email || "", postalAddress: settings.postalAddress, unsubscribeUrl: "#" });
  const main = versions.find((v) => v.language === c.default_language) ?? versions[0];
  // The fields of the lists it goes to, each key once.
  const fields = [...new Map(fieldRows.filter((f) => chosen.includes(f.list_id)).map((f) => [f.key, { key: f.key, label: f.label }])).values()];

  return (
    <CampaignBuilder
      campaignId={c.id}
      origin={new URL(ri.request.url).origin}
      name={c.name}
      document={document}
      words={words}
      languages={versions.map((v) => v.language)}
      unreadable={unreadable}
      defaultLanguage={c.default_language}
      person={person}
      people={people}
      footers={footers}
      subject={main?.subject ?? ""}
      preview={main?.preview ?? ""}
      fields={fields}
      email={user.email}
      savedBlocks={savedBlocks(saved)}
      testSets={testSets}
    />
  );
}

/** The saved blocks to offer: one whose JSON doesn't read is left out rather than stopping the page. */
function savedBlocks(rows: { id: string; name: string; item: string }[]) {
  return rows.flatMap((b) => {
    try {
      return [{ id: b.id, name: b.name, item: JSON.parse(b.item) }];
    } catch {
      return [];
    }
  });
}
