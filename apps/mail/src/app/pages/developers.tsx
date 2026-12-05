import { env } from "cloudflare:workers";
import type { RequestInfo } from "rwsdk/worker";
import { Plus } from "lucide-react";
import {
  createWebhookAction,
  deleteWebhookAction,
  retryDeliveryAction,
  revokeKeyAction,
  rotateSecretAction,
  testWebhookAction,
  updateWebhookAction,
} from "@/app/actions/admin";
import { ActionButton, ActionForm, ConfirmAction, FormDialog } from "@/app/components/action-form";
import { Code, CodeSamples, type Sample } from "@/app/components/code-samples";
import { highlight } from "@/lib/highlight";
import { FormSelect, type Option } from "@/app/components/form-select";
import { type AccessTargets, type AccessValue, EditKeyAccessDialog, NewKeyDialog } from "@/app/components/key-dialog";
import { PageHeader, Shell } from "@/app/components/shell";
import { Field, Section, StatusBadge, pinned } from "@/app/components/section";
import { Button } from "@/app/components/ui/button";
import { Checkbox } from "@/app/components/ui/checkbox";
import { Input } from "@/app/components/ui/input";
import { Switch } from "@/app/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/components/ui/table";
import { missing, showError } from "@/app/pages/errors";
import { PageTabs, type PageTab } from "@/app/components/page-tabs";
import { Pager } from "@/app/components/pager";
import { pageWindow } from "@/lib/pages";
import { AccessSummary, grantValue, listGrantValue, targetNames } from "@/app/components/access-summary";
import { ConnectionCards } from "@/app/components/connections";
import { EmptyState, NoKeyArt, NoWebhookArt } from "@/app/components/empty-state";
import { BottomBar, TabHeading, itemCard, tableCard } from "@/app/components/bottom-bar";
import { type ApiKeyRow, type Grant, type ListGrant, listActiveGrants, listActiveListGrants, listConnections } from "@/lib/apikeys";
import { type Mailbox } from "@/lib/db";
import { formatDate } from "@/lib/util";
import { cn } from "@/lib/utils";
import { type DeliveryRow, EVENTS, type WebhookRow, publicUrl } from "@/lib/webhooks";
import { i18n } from "@/lib/i18n";
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";

const listMailboxes = async () =>
  (await env.DB.prepare("SELECT id, address FROM mailboxes ORDER BY address").all<Pick<Mailbox, "id" | "address">>()).results;

const mailboxOptions = (list: { id: string; address: string }[]): Option[] => [
  { value: "all", label: t({ id: "developers.all_mailboxes", message: "All mailboxes" }) },
  ...list.map((m) => ({ value: m.id, label: m.address })),
];

/** Fields shared by "New webhook" and the webhook settings. */
function HookFields({ mailboxes, hook }: { mailboxes: { id: string; address: string }[]; hook?: WebhookRow }) {
  const events = new Set(hook ? hook.events.split(",") : ["message.received"]);
  return (
    <>
      {hook && <input type="hidden" name="id" value={hook.id} />}
      <Field label={t({ id: "developers.name", message: "Name" })}>
        <Input name="name" placeholder={t({ id: "developers.invoice_processor", message: "Invoice processor" })} defaultValue={hook?.name} required autoFocus={!hook} />
      </Field>
      <Field label={t({ id: "developers.url", message: "URL" })} hint={t({ id: "developers.must_https_we_post", message: "Must be https. We POST each event here." })}>
        <Input name="url" type="url" placeholder={t({ id: "developers.https_agents_example_com", message: "https://agents.example.com/hooks/mail" })} defaultValue={hook?.url} required />
      </Field>
      <Field
        label={t({ id: "developers.mailbox", message: "Mailbox" })}
        hint={t({ id: "developers.mailbox_hint_lists", message: "For message events. Subscriber events are sent whatever the mailbox." })}
      >
        <FormSelect name="mailbox_id" options={mailboxOptions(mailboxes)} defaultValue={hook?.mailbox_id ?? "all"} aria-label={t({ id: "developers.mailbox", message: "Mailbox" })} />
      </Field>
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 text-sm font-medium">{t({ id: "developers.events", message: "Events" })}</legend>
        {EVENTS.map((e) => (
          <label key={e.id} className="flex items-center gap-2.5 text-sm">
            <Checkbox name="events" value={e.id} defaultChecked={events.has(e.id)} />
            {i18n._(e.label)} <code className="font-mono text-xs text-muted-foreground">{e.id}</code>
          </label>
        ))}
      </fieldset>
    </>
  );
}

/* ---------- Quick reference ---------- */

/** The GentleMail docs. They follow the latest release, so a much older instance may lack some of what they describe. */
const DOCS = {
  sdk: "https://gentlemail.dev/docs/sdk/",
  api: "https://gentlemail.dev/docs/api/",
  webhooks: "https://gentlemail.dev/docs/webhooks/",
  npm: "https://www.npmjs.com/package/gentlemail",
};

const link = "font-medium text-foreground underline underline-offset-4 hover:no-underline";
const mono = (s: string) => <code className="font-mono">{s}</code>;

/** Send, read and webhooks, each with the SDK and over HTTP. `base` is this instance's URL. */
/** Each sample colored on the server: TypeScript for the SDK, the HTTP one as its `httpLang` says. */
const colorSamples = (list: Sample[]) =>
  Promise.all(list.map(async (s) => ({ ...s, sdkTokens: await highlight(s.sdk, "typescript"), httpTokens: await highlight(s.http, s.httpLang ?? "http") })));

const samples = (base: string, example: string): Sample[] => [
  {
    title: t({ id: "developers.send_email", message: "Send an email" }),
    sdk: `import { GentleMail } from "gentlemail";

const mail = new GentleMail({ url: "${base}", apiKey: process.env.GENTLEMAIL_KEY });

await mail.send({
  from: "${example}",
  to: "someone@example.com",
  subject: "Your invoice",
  text: "Hello, the invoice is attached.",
  attachments: [{ filename: "invoice.pdf", content: pdfBytes }], // bytes or base64
});`,
    httpLang: "shellscript",
    http: `curl ${base}/api/v1/send \\
  -H "Authorization: Bearer $GENTLEMAIL_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "from": "${example}",
    "to": ["someone@example.com"],
    "subject": "Your invoice",
    "text": "Hello, the invoice is attached.",
    "attachments": [{ "filename": "invoice.pdf", "content": "<base64>", "content_type": "application/pdf" }]
  }'`,
    sdkNote: (
      <Trans id="developers.send_sdk_note">
        Optional: {mono("html")}, {mono("cc")}, {mono("bcc")}, {mono("signature: true")}. To answer in the same thread, use{" "}
        {mono("mail.messages.reply(message, { text })")}.
      </Trans>
    ),
    httpNote: (
      <Trans id="developers.send_http_note">
        Optional: {mono("html")}, {mono("cc")}, {mono("bcc")}, {mono("signature: true")}, and {mono("reply_to_message_id")} to
        answer in the same thread.
      </Trans>
    ),
  },
  {
    title: t({ id: "developers.read_mail", message: "Read mail" }),
    sdk: `const mailboxes = await mail.mailboxes.list();       // the ones this key can use
const unread = await mail.messages.list({ mailbox: "${example}", unread: true });
const message = await mail.messages.get(unread[0].id);  // full text and HTML
await mail.messages.update(message.id, "archive");       // read, unread, star, unstar, archive, trash, spam, inbox
await mail.messages.reply(message, { text: "Thanks, we're on it." });
const file = await mail.attachments.download(message.attachments[0].url);`,
    http: `GET  /api/v1/mailboxes
GET  /api/v1/messages?mailbox=${example}&folder=inbox&unread=true&since=2026-11-01
GET  /api/v1/messages/{id}             full text, raw HTML, attachment links
GET  /api/v1/attachments/{id}          file bytes
POST /api/v1/messages/{id}  {"action":"archive"}   read, unread, star, unstar, archive, trash, spam, inbox`,
    sdkNote: <>{t({ id: "developers.reading_needs_key_read", message: "Reading needs a key with the Read permission on that mailbox, marking and moving needs Organize, and sending needs Send." })}</>,
    httpNote: <>{t({ id: "developers.reading_needs_key_read", message: "Reading needs a key with the Read permission on that mailbox, marking and moving needs Organize, and sending needs Send." })}</>,
  },
  {
    title: t({ id: "developers.receive_webhooks", message: "Receive webhooks" }),
    sdk: `import { verifyWebhook } from "gentlemail";

export default {
  async fetch(request, env) {
    const event = await verifyWebhook(request, env.WEBHOOK_SECRET).catch(() => null);
    if (!event) return new Response("Bad signature", { status: 401 });

    if (event.event === "message.received") {
      console.log(event.data.from.address, event.data.subject);
    }
    return new Response("OK");
  },
};`,
    http: `POST <your url>
X-GentleMail-Event: message.received
X-GentleMail-Delivery: <id, use it to ignore duplicates>
X-GentleMail-Timestamp: <unix seconds>
X-GentleMail-Signature: v1=<hex HMAC-SHA256(secret, timestamp + "." + body)>

{ "id": "...", "event": "message.received", "created_at": "...",
  "data": { "id", "thread_id", "mailbox", "from", "to", "subject", "text", "attachments": [{ "url", ... }], ... } }`,
    sdkNote: (
      <Trans id="developers.webhook_sdk_note">
        {mono("verifyWebhook")} checks the signature and refuses events older than five minutes. Answer with any 2xx within 10
        seconds; anything else is retried after 1 min, 5 min, 30 min, 2 h, 6 h and 12 h.
      </Trans>
    ),
    httpNote: (
      <>
        {t({
          id: "developers.webhook_http_note",
          message:
            "Check the signature and reject timestamps older than five minutes. Answer with any 2xx status within 10 seconds; anything else is retried after 1 min, 5 min, 30 min, 2 h, 6 h and 12 h. Attachment URLs need a key with the Read permission.",
        })}
      </>
    ),
  },
];

/* ---------- /admin/api/:tab ---------- */

/** The API tabs of Admin, each its own address: /admin/api/keys (also /admin/api), /assistants, /webhooks, /reference. */
const API_TABS = ["keys", "assistants", "webhooks", "reference"] as const;
type ApiTab = (typeof API_TABS)[number];
const isApiTab = (s: string): s is ApiTab => (API_TABS as readonly string[]).includes(s);
export const apiTabHref = (tab: ApiTab) => `/admin/api/${tab}`;

/**
 * Admin's tabs: Domains (/admin/domains, also /admin), Users, Mailboxes, then API keys, Connected assistants, Webhooks
 * and Quick reference. Each shows how many it holds; `counts` is returned for the API tabs' paging.
 */
export async function adminTabs(active: "domains" | "users" | "mailboxes" | "updates" | ApiTab) {
  const counts = (await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM domains) AS domains,
            (SELECT COUNT(*) FROM users) AS users,
            (SELECT COUNT(*) FROM mailboxes) AS mailboxes,
            (SELECT COUNT(*) FROM api_keys WHERE user_id IS NULL) AS keys,
            (SELECT COUNT(*) FROM api_keys WHERE user_id IS NOT NULL AND revoked_at IS NULL) AS assistants,
            (SELECT COUNT(*) FROM webhooks) AS webhooks`,
  ).first<Record<"domains" | "users" | "mailboxes" | "keys" | "assistants" | "webhooks", number>>())!;
  const tabs: PageTab[] = [
    { href: "/admin/domains", label: t({ id: "admin.domains", message: "Domains" }), count: counts.domains, active: active === "domains" },
    { href: "/admin/users", label: t({ id: "admin.users", message: "Users" }), count: counts.users, active: active === "users" },
    { href: "/admin/mailboxes", label: t({ id: "admin.mailboxes", message: "Mailboxes" }), count: counts.mailboxes, active: active === "mailboxes" },
    { href: apiTabHref("keys"), label: t({ id: "developers.api_keys", message: "API keys" }), count: counts.keys, active: active === "keys" },
    { href: apiTabHref("assistants"), label: t({ id: "connections.title", message: "Connected assistants" }), count: counts.assistants, active: active === "assistants" },
    { href: apiTabHref("webhooks"), label: t({ id: "developers.webhooks", message: "Webhooks" }), count: counts.webhooks, active: active === "webhooks" },
    { href: apiTabHref("reference"), label: t({ id: "developers.quick_reference", message: "Quick reference" }), active: active === "reference" },
    { href: "/admin/updates", label: t({ id: "updates.tab", message: "Updates" }), active: active === "updates" },
  ];
  return { tabs, counts };
}

/** What Admin is for, under its title on every tab. */
export const adminSub = () =>
  t({ id: "admin.sub", message: "The domains, people and mailboxes of this app, and the programs and assistants that use it." });

/** Admin's tab row, on /admin and on each API tab. */
export const AdminTabs = ({ tabs }: { tabs: PageTab[] }) => (
  <PageTabs tabs={tabs} label={t({ id: "admin.sections", message: "Admin sections" })} className="mb-6" />
);

export async function DevelopersPage(ri: RequestInfo) {
  const { ctx, request, params } = ri;
  const tab = params.tab ?? "keys";
  if (!isApiTab(tab)) return showError(ri, "page");
  const asked = new URL(request.url).searchParams.get("page");

  const mailboxes = await listMailboxes();
  const { results: domains } = await env.DB.prepare("SELECT id, name FROM domains ORDER BY name").all<{ id: string; name: string }>();
  const targets: AccessTargets = { domains, mailboxes };
  const names = targetNames(targets);
  const label = (id: string | null) =>
    id
      ? (names.get(`mailbox:${id}`) ?? t({ id: "developers.deleted_mailbox", message: "deleted mailbox" }))
      : t({ id: "developers.all_mailboxes", message: "All mailboxes" });
  const base = publicUrl() || new URL(request.url).origin;
  const example = mailboxes[0]?.address ?? "hello@example.com";

  // Each tab shows how many it holds; only the open tab's rows are read, a page at a time.
  const { tabs, counts } = await adminTabs(tab);
  const pager = (section: ApiTab, w: { page: number; pages: number }) => (
    <Pager page={w.page} pages={w.pages} href={(n) => `${apiTabHref(section)}?page=${n}`} section={section} className="mt-4" />
  );

  let body: React.ReactNode;
  if (tab === "keys") {
    const w = pageWindow(counts.keys, asked);
    const [{ results: keys }, allGrants, allListGrants, { results: lists }] = await Promise.all([
      env.DB.prepare("SELECT * FROM api_keys WHERE user_id IS NULL ORDER BY revoked_at IS NOT NULL, created_at DESC LIMIT ? OFFSET ?")
        .bind(w.size, w.offset)
        .all<ApiKeyRow>(),
      listActiveGrants(),
      listActiveListGrants(),
      env.DB.prepare("SELECT id, name FROM lists ORDER BY name COLLATE NOCASE").all<{ id: string; name: string }>(),
    ]);
    const listNames = new Map(lists.map((l) => [l.id, l.name]));
    const grantsByKey = new Map<string, Grant[]>();
    for (const g of allGrants) grantsByKey.set(g.key_id, [...(grantsByKey.get(g.key_id) ?? []), g]);
    const grantsOf = (id: string) => grantsByKey.get(id) ?? [];
    const listGrantsByKey = new Map<string, ListGrant[]>();
    for (const g of allListGrants) listGrantsByKey.set(g.key_id, [...(listGrantsByKey.get(g.key_id) ?? []), g]);
    const listGrantsOf = (id: string) => listGrantsByKey.get(id) ?? [];
    body = (
      <>
        <div id="keys" className="min-w-0 scroll-mt-4">
          <TabHeading
            title={t({ id: "developers.api_keys", message: "API keys" })}
            description={t({ id: "developers.give_each_key_read", message: "Give each key Read, Organize and/or Send on all mailboxes, whole domains or the mailboxes you pick." })}
            action={<NewKeyDialog targets={targets} lists={lists} />}
          />
          {keys.length === 0 ? (
            <EmptyState
              art={<NoKeyArt />}
              title={t({ id: "developers.no_keys_title", message: "No API keys yet." })}
              hint={t({
                id: "developers.no_keys_hint",
                message: "Create one with New key for each program that sends or reads mail. It's shown only once, so keep it in that program's secrets.",
              })}
            />
          ) : (
            // The table is the card; the area around it stays the page.
            <div className={tableCard}>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className={pinned}>{t({ id: "developers.name", message: "Name" })}</TableHead>
                    <TableHead>{t({ id: "developers.access", message: "Access" })}</TableHead>
                    <TableHead>{t({ id: "developers.last_used", message: "Last used" })}</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {keys.map((k) => (
                    <TableRow
                      key={k.id}
                      className={cn(k.revoked_at && "opacity-50")}
                    >
                      <TableCell className={cn(pinned, "min-w-32 whitespace-normal")}>
                        <div className="font-medium">{k.name}</div>
                        <div className="font-mono text-xs text-muted-foreground">{k.prefix}…</div>
                      </TableCell>
                      <TableCell className="min-w-56 whitespace-normal">
                        {k.revoked_at ? <span className="text-muted-foreground">{t({ id: "developers.none", message: "None" })}</span> : <AccessSummary grants={grantsOf(k.id)} names={names} listGrants={listGrantsOf(k.id)} lists={listNames} />}
                      </TableCell>
                      <TableCell className="min-w-28 whitespace-normal text-muted-foreground">
                        {k.last_used_at ? formatDate(k.last_used_at, true) : t({ id: "connections.never", message: "Never" })}
                      </TableCell>
                      <TableCell className="text-right">
                        {k.revoked_at ? (
                          <span className="text-xs text-muted-foreground">{t({ id: "developers.revoked", message: "Revoked" })}</span>
                        ) : (
                          <div className="flex justify-end gap-1">
                            <EditKeyAccessDialog
                              keyId={k.id}
                              name={k.name}
                              targets={targets}
                              initial={grantValue(grantsOf(k.id))}
                              lists={lists}
                              listInitial={listGrantValue(listGrantsOf(k.id))}
                            />
                            <ConfirmAction
                              trigger={
                                <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive">
                                  {t({ id: "developers.revoke", message: "Revoke" })}
                                </Button>
                              }
                              title={`Revoke “${k.name}”?`}
                              description={t({ id: "developers.programs_using_key_are", message: "Programs using this key are refused from the next request. This can't be undone." })}
                              confirmLabel={t({ id: "developers.revoke_key", message: "Revoke key" })}
                              action={revokeKeyAction}
                              args={[k.id]}
                            />
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {pager("keys", w)}
        </div>
        <BottomBar className="*:w-full">
          <NewKeyDialog targets={targets} lists={lists} />
        </BottomBar>
      </>
    );
  } else if (tab === "assistants") {
    const w = pageWindow(counts.assistants, asked);
    const [connections, grants, listGrants, { results: lists }] = await Promise.all([
      listConnections(undefined, { limit: w.size, offset: w.offset }),
      listActiveGrants("connections"),
      listActiveListGrants("connections"),
      env.DB.prepare("SELECT id, name FROM lists ORDER BY name COLLATE NOCASE").all<{ id: string; name: string }>(),
    ]);
    body = (
      <ConnectionCards
        id="assistants"
        connections={connections}
        grants={grants}
        names={names}
        listGrants={listGrants}
        lists={new Map(lists.map((l) => [l.id, l.name]))}
        mcpUrl={`${base}/mcp`}
        footer={pager("assistants", w)}
      />
    );
  } else if (tab === "webhooks") {
    const w = pageWindow(counts.webhooks, asked);
    const { results: hooks } = await env.DB.prepare(
      `SELECT w.*,
         (SELECT status FROM webhook_deliveries d WHERE d.webhook_id = w.id ORDER BY created_at DESC LIMIT 1) AS last_status,
         (SELECT COUNT(*) FROM webhook_deliveries d WHERE d.webhook_id = w.id AND d.status = 'failed') AS failed
       FROM webhooks w ORDER BY w.created_at DESC LIMIT ? OFFSET ?`,
    )
      .bind(w.size, w.offset)
      .all<WebhookRow & { last_status: string | null; failed: number }>();
    // Experiment: no card around the tab. The list sits on the page, each webhook its own card. New webhook is right of
    // the headline from md up, and in a bar pinned to the bottom of the screen on phones.
    const newWebhook = (
      <FormDialog
        trigger={
          <Button>
            <Plus /> {t({ id: "developers.new_webhook", message: "New webhook" })}
          </Button>
        }
        title={t({ id: "developers.new_webhook", message: "New webhook" })}
        description={t({ id: "developers.youll_get_signing_secret", message: "You'll get its signing secret on the next screen." })}
        action={createWebhookAction}
        submitLabel={t({ id: "developers.add_webhook", message: "Add webhook" })}
      >
        <HookFields mailboxes={mailboxes} />
      </FormDialog>
    );
    body = (
      <>
        <div id="webhooks" className="min-w-0 scroll-mt-4">
          <TabHeading
            title={t({ id: "developers.webhooks", message: "Webhooks" })}
            description={t({ id: "developers.we_post_signed_json", message: "We POST a signed JSON event to your URL when mail arrives or is sent. Failed deliveries are retried for about a day." })}
            action={newWebhook}
          />
          {hooks.length === 0 ? (
            <EmptyState
              art={<NoWebhookArt />}
              title={t({ id: "developers.no_webhooks_title", message: "No webhooks yet." })}
              hint={t({
                id: "developers.no_webhooks_hint",
                message: "Add one with New webhook: when mail arrives or is sent, we POST a signed event to your URL, ready to start a workflow.",
              })}
            />
          ) : (
            // Each webhook is its own card; the area around them stays the page.
            <ul className="grid gap-2">
              {hooks.map((h) => (
                <li key={h.id}>
                  <a
                    href={`/admin/webhooks/${h.id}`}
                    className={cn(itemCard, "flex flex-wrap items-center gap-x-4 gap-y-1 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none")}
                  >
                    {/* Phones: name and status, then the URL on its own line, then mailbox and failures. */}
                    <span className="min-w-0 font-medium max-sm:flex-auto sm:min-w-40">{h.name}</span>
                    <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground max-sm:order-2 max-sm:basis-full">{h.url}</span>
                    <span className="text-xs text-muted-foreground max-sm:order-3">{label(h.mailbox_id)}</span>
                    {h.failed > 0 && <span className="text-xs font-medium text-destructive max-sm:order-4">{h.failed} failed</span>}
                    <span className="max-sm:order-1">
                      <StatusBadge on={!!h.active} onLabel={t({ id: "developers.on", message: "On" })} offLabel={t({ id: "developers.off", message: "Off" })} />
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
          {pager("webhooks", w)}
        </div>
        <BottomBar className="*:w-full">
          {newWebhook}
        </BottomBar>
      </>
    );
  } else {
    body = (
      <Section
        id="reference"
        title={t({ id: "developers.quick_reference", message: "Quick reference" })}
        description={t({ id: "developers.use_sdk_or_http", message: "Use the JavaScript SDK, or call the HTTP API from any language. Each example runs as is with one of your API keys." })}
      >
          <CodeSamples
            intro={{
              sdk: (
                <>
                  <Trans id="developers.sdk_intro">
                    Install{" "}
                    <a href={DOCS.npm} className={link}>
                      gentlemail
                    </a>{" "}
                    from npm: typed, no dependencies, runs on Workers, Node 20+, Deno and Bun. It also checks webhook signatures for you.
                  </Trans>
                  <Code tokens={await highlight("npm install gentlemail", "shellscript")}>npm install gentlemail</Code>
                </>
              ),
              http: (
                <Trans id="developers.http_intro">
                  Base URL <code className="font-mono text-foreground">{base}/api/v1</code>. Send the key as a Bearer token.
                </Trans>
              ),
            }}
            samples={await colorSamples(samples(base, example))}
          />
          <p className="mt-6 border-t pt-4 text-sm text-muted-foreground">
            {t({ id: "developers.docs_more", message: "Go further in the docs:" })}{" "}
            <a href={DOCS.sdk} className={link}>
              {t({ id: "developers.sdk_guide", message: "SDK guide" })}
            </a>
            {" · "}
            <a href={DOCS.api} className={link}>
              {t({ id: "developers.api_reference", message: "API reference" })}
            </a>
            {" · "}
            <a href={DOCS.webhooks} className={link}>
              {t({ id: "developers.webhooks", message: "Webhooks" })}
            </a>
          </p>
      </Section>
    );
  }

  return (
    <Shell user={ctx.user!} folder="admin">
      <PageHeader
        title={t({ id: "admin.admin", message: "Admin" })}
        sub={adminSub()}
      />
      <AdminTabs tabs={tabs} />
      {body}
    </Shell>
  );
}

const deliveryStatus = (s: string) =>
  ({
    success: t({ id: "developers.status_success", message: "success" }),
    failed: t({ id: "developers.status_failed", message: "failed" }),
    pending: t({ id: "developers.status_pending", message: "pending" }),
  })[s] ?? s;

const statusStyle: Record<string, string> = {
  success: "bg-lime/25 text-foreground dark:bg-lime/15 dark:text-lime",
  pending: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  failed: "bg-destructive/10 text-destructive",
};

export async function WebhookPage(ri: RequestInfo) {
  const { params, ctx } = ri;
  const hook = await env.DB.prepare("SELECT * FROM webhooks WHERE id = ?").bind(params.id).first<WebhookRow>();
  if (!hook) return missing(ri, "webhook");
  const mailboxes = await listMailboxes();
  const { results: deliveries } = await env.DB.prepare(
    "SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at DESC LIMIT 30",
  )
    .bind(hook.id)
    .all<DeliveryRow>();

  return (
    <Shell user={ctx.user!} folder="admin">
      <PageHeader title={hook.name} back={{ href: "/admin/api/webhooks", label: t({ id: "developers.webhooks", message: "Webhooks" }) }} sub={<span className="[overflow-wrap:anywhere]">{hook.url}</span>}>
        <ActionButton variant="outline" action={testWebhookAction} args={[hook.id]}>
          {t({ id: "developers.send_test_event", message: "Send test event" })}
        </ActionButton>
      </PageHeader>

      <div className="grid gap-6 xl:grid-cols-2">
        <Section title={t({ id: "developers.signing_secret", message: "Signing secret" })} description={t({ id: "developers.receiver_uses_check_request", message: "Your receiver uses it to check that a request really comes from this app." })}>
          <details className="group">
            <summary className="cursor-pointer text-sm font-medium select-none">{t({ id: "developers.show_secret", message: "Show secret" })}</summary>
            <input readOnly value={hook.secret} aria-label={t({ id: "developers.signing_secret", message: "Signing secret" })} className="mt-3 w-full rounded-md border bg-card px-3 py-2 font-mono text-sm select-all" />
          </details>
          <div className="mt-4">
            <ConfirmAction
              trigger={
                <Button variant="ghost" size="sm" className="-ml-3 text-muted-foreground">
                  {t({ id: "developers.generate_new_secret_2", message: "Generate a new secret" })}
                </Button>
              }
              title={t({ id: "developers.generate_new_secret", message: "Generate a new secret?" })}
              description={t({ id: "developers.old_one_stops_working", message: "The old one stops working right away, so deliveries fail until your receiver uses the new one." })}
              confirmLabel={t({ id: "developers.generate_secret", message: "Generate secret" })}
              action={rotateSecretAction}
              args={[hook.id]}
            />
          </div>
        </Section>

        <Section title={t({ id: "developers.settings", message: "Settings" })}>
          <ActionForm action={updateWebhookAction} submitLabel={t({ id: "developers.save_webhook", message: "Save webhook" })}>
            <HookFields mailboxes={mailboxes} hook={hook} />
            <label className="flex items-center gap-3 text-sm">
              <Switch name="active" defaultChecked={!!hook.active} />
              <span className="font-medium">{t({ id: "developers.on", message: "On" })}</span>
            </label>
          </ActionForm>
        </Section>

        <Section title={t({ id: "developers.recent_deliveries", message: "Recent deliveries" })} description={t({ id: "developers.last_30_attempts_newest", message: "The last 30 attempts, newest first." })} className="xl:col-span-2">
          {deliveries.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t({ id: "developers.nothing_sent_yet_use", message: "Nothing sent yet. Use “Send test event” to try your receiver." })}</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {deliveries.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
                  <span className={cn("rounded-sm px-2 py-0.5 text-xs font-semibold", statusStyle[d.status])}>{deliveryStatus(d.status)}</span>
                  <span className="font-mono text-xs">{d.event}</span>
                  {/* Phones: status, event and date; then the response and Retry; then the error, in full. */}
                  <span className="text-xs text-muted-foreground tabular-nums max-sm:order-2 max-sm:grow max-sm:basis-1/2">
                    {d.last_status
                      ? `HTTP ${d.last_status}`
                      : d.attempts
                        ? t({ id: "developers.no_response", message: "no response" })
                        : t({ id: "developers.queued", message: "queued" })}
                    , {t({ id: "developers.attempts", message: plural(d.attempts, { one: "# attempt", other: "# attempts" }) })}
                  </span>
                  {d.last_error && (
                    <span className="min-w-0 flex-1 truncate text-xs text-destructive max-sm:order-4 max-sm:line-clamp-2 max-sm:basis-full max-sm:whitespace-normal max-sm:[overflow-wrap:anywhere]" title={d.last_error}>
                      {d.last_error}
                    </span>
                  )}
                  <span className="ml-auto text-xs text-muted-foreground tabular-nums max-sm:order-1">{formatDate(d.created_at, true)}</span>
                  {d.status !== "success" && d.event !== "ping" && (
                    <ActionButton variant="ghost" size="sm" className="h-7 max-sm:order-3 max-sm:-my-1" action={retryDeliveryAction} args={[hook.id, d.id]}>
                      {t({ id: "developers.retry_now", message: "Retry now" })}
                    </ActionButton>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title={t({ id: "developers.delete_webhook", message: "Delete webhook" })} tone="danger" description={t({ id: "developers.stops_all_deliveries_removes", message: "Stops all deliveries and removes their history." })} className="xl:col-span-2">
          <ConfirmAction
            trigger={<Button variant="destructive">Delete {hook.name}</Button>}
            title={`Delete ${hook.name}?`}
            description={t({ id: "developers.no_more_events_are", message: "No more events are sent to this URL, and the delivery history is removed." })}
            confirmLabel={t({ id: "developers.delete_webhook", message: "Delete webhook" })}
            action={deleteWebhookAction}
            args={[hook.id]}
          />
        </Section>
      </div>
    </Shell>
  );
}
