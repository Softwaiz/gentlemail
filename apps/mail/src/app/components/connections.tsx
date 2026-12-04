import { disconnectAssistantAction } from "@/app/actions/connections";
import { ConfirmAction } from "@/app/components/action-form";
import { AccessSummary } from "@/app/components/access-summary";
import { TabHeading, itemCard } from "@/app/components/bottom-bar";
import { Code } from "@/app/components/code-samples";
import { CopyButton } from "@/app/components/copy-button";
import { Section, pinned } from "@/app/components/section";
import { Button } from "@/app/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/components/ui/table";
import type { Connection, Grant, ListGrant } from "@/lib/apikeys";
import { formatDate } from "@/lib/util";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/**
 * AI assistants connected by signing in (MCP + OAuth), with a Disconnect
 * button each: on the Security page your own, on API & webhooks everyone's.
 */
/**
 * The empty state's picture: an assistant's chat bubble linked to the mail server by a dashed line that isn't
 * connected yet. Its dashes drift toward the server (CSS, only when motion is allowed).
 */
function NoAssistantArt() {
  return (
    <svg viewBox="0 0 160 72" className="h-20 w-auto text-muted-foreground sm:h-24" fill="none" aria-hidden="true">
      {/* The assistant: a chat bubble with a spark. */}
      <path d="M8 14a8 8 0 0 1 8-8h28a8 8 0 0 1 8 8v20a8 8 0 0 1-8 8H26l-9 8v-8h-1a8 8 0 0 1-8-8z" className="fill-card stroke-current" strokeWidth="1.5" />
      <path d="M30 15l2.2 5.3L37.5 22.5l-5.3 2.2L30 30l-2.2-5.3-5.3-2.2 5.3-2.2z" className="fill-unread" />
      {/* The link that isn't made yet. */}
      <path d="M58 26h44" className="stroke-current motion-safe:animate-[dash-drift_1.6s_linear_infinite]" strokeWidth="1.5" strokeDasharray="4 5" strokeLinecap="round" />
      <circle cx="80" cy="26" r="7" className="fill-background stroke-current" strokeWidth="1.5" />
      <path d="M77.5 23.5l5 5m0-5l-5 5" className="stroke-current" strokeWidth="1.5" strokeLinecap="round" />
      {/* The mail server: a stack with an envelope. */}
      <rect x="108" y="6" width="44" height="40" rx="8" className="fill-card stroke-current" strokeWidth="1.5" />
      <rect x="117" y="16" width="26" height="18" rx="2.5" className="stroke-current" strokeWidth="1.5" />
      <path d="M117.5 17.5l12.5 9 12.5-9" className="stroke-current" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M116 56h36M124 64h20" className="stroke-current opacity-40" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Groups grants by the assistant (key) they belong to. */
function byConnection<G extends { key_id: string }>(grants: G[]) {
  const map = new Map<string, G[]>();
  for (const g of grants) {
    const list = map.get(g.key_id);
    if (list) list.push(g);
    else map.set(g.key_id, [g]);
  }
  return map;
}

function DisconnectButton({ c }: { c: Connection }) {
  return (
    <ConfirmAction
      trigger={
        <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive">
          {t({ id: "connections.disconnect", message: "Disconnect" })}
        </Button>
      }
      title={t({ id: "connections.disconnect_title", message: `Disconnect “${c.name}”?` })}
      description={t({ id: "connections.disconnect_body", message: "It is refused from its next request. To use it again, connect it again and sign in." })}
      confirmLabel={t({ id: "connections.disconnect", message: "Disconnect" })}
      action={disconnectAssistantAction}
      args={[c.id]}
    />
  );
}

/**
 * Experiment (API & webhooks → Connected assistants): no card around the tab, each assistant its own card. The server
 * address to connect one is a card under the description, with a Copy button.
 */
export function ConnectionCards({
  connections,
  grants,
  names,
  listGrants = [],
  lists,
  mcpUrl,
  id,
  footer,
}: {
  connections: Connection[];
  grants: (Grant & { key_id: string })[];
  names: Map<string, string>;
  listGrants?: (ListGrant & { key_id: string })[];
  lists?: Map<string, string>;
  mcpUrl: string;
  id?: string;
  footer?: React.ReactNode;
}) {
  const byKey = byConnection(grants);
  const listsByKey = byConnection(listGrants);
  return (
    <>
      <div id={id} className="min-w-0 scroll-mt-4">
        <TabHeading
          title={t({ id: "connections.title", message: "Connected assistants" })}
          description={t({
            id: "connections.intro",
            message:
              "AI assistants such as Claude or ChatGPT, connected by signing in. Each reaches only the mailboxes and lists chosen when it connected. To connect one, add this server address to it as an MCP server or custom connector:",
          })}
        />
        {/* What the description points to: a card of its own, right under it. */}
        <div className="mb-6 flex items-center gap-3 rounded-lg border bg-card px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="text-xs text-muted-foreground">{t({ id: "connections.server_address", message: "Server address" })}</div>
            <div className="truncate font-mono text-[13px]" title={mcpUrl}>
              {mcpUrl}
            </div>
          </div>
          <CopyButton text={mcpUrl} variant="default" className="shrink-0" />
        </div>
        {connections.length === 0 ? (
          <div className="flex flex-col items-center px-4 py-12 text-center">
            <NoAssistantArt />
            <p className="mt-5 font-medium">{t({ id: "connections.none", message: "No assistant connected yet." })}</p>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              {t({
                id: "connections.none_hint",
                message: "Add the address above to Claude, ChatGPT or another assistant, then sign in from it. It shows up here, with what it can reach.",
              })}
            </p>
          </div>
        ) : (
          <ul className="grid gap-2">
            {connections.map((c) => (
              <li key={c.id} className={cn(itemCard, "grid gap-2")}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium">{c.name}</div>
                    <div className="text-xs [overflow-wrap:anywhere] text-muted-foreground">
                      {c.user_email} · {t({ id: "connections.connected", message: `connected ${formatDate(c.created_at)}` })}
                    </div>
                  </div>
                  <div className="-mt-1 -mr-2 shrink-0">
                    <DisconnectButton c={c} />
                  </div>
                </div>
                <AccessSummary grants={byKey.get(c.id) ?? []} names={names} listGrants={listsByKey.get(c.id)} lists={lists} />
                <div className="text-xs text-muted-foreground">
                  {t({ id: "connections.last_used", message: "Last used" })}:{" "}
                  {c.last_used_at ? formatDate(c.last_used_at, true) : t({ id: "connections.never", message: "Never" })}
                </div>
              </li>
            ))}
          </ul>
        )}
        {footer}
      </div>
    </>
  );
}

export function Connections({
  connections,
  grants,
  names,
  listGrants = [],
  lists,
  mcpUrl,
  showOwner = false,
  id,
  footer,
}: {
  connections: Connection[];
  grants: (Grant & { key_id: string })[];
  names: Map<string, string>;
  /** Lists given to assistants, and the lists' names by id. */
  listGrants?: (ListGrant & { key_id: string })[];
  lists?: Map<string, string>;
  mcpUrl: string;
  showOwner?: boolean;
  /** The section's id, to link to it (`#id`). */
  id?: string;
  /** Under the table: the pager on API & webhooks. */
  footer?: React.ReactNode;
}) {
  const byKey = byConnection(grants);
  const listsByKey = byConnection(listGrants);
  return (
    <Section
      id={id}
      title={t({ id: "connections.title", message: "Connected assistants" })}
      description={
        <>
          {t({
            id: "connections.intro",
            message:
              "AI assistants such as Claude or ChatGPT, connected by signing in. Each reaches only the mailboxes and lists chosen when it connected. To connect one, add this server address to it as an MCP server or custom connector:",
          })}
        </>
      }
    >
      <div className="grid gap-4">
        <Code>{mcpUrl}</Code>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={pinned}>{t({ id: "connections.assistant", message: "Assistant" })}</TableHead>
              <TableHead>{t({ id: "connections.access", message: "Access" })}</TableHead>
              <TableHead>{t({ id: "connections.last_used", message: "Last used" })}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {connections.map((c) => (
              <TableRow key={c.id}>
                <TableCell className={cn(pinned, "min-w-32 whitespace-normal")}>
                  <div className="font-medium">{c.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {showOwner ? `${c.user_email} · ` : ""}
                    {t({ id: "connections.connected", message: `connected ${formatDate(c.created_at)}` })}
                  </div>
                </TableCell>
                <TableCell className="min-w-56 whitespace-normal">
                  <AccessSummary grants={byKey.get(c.id) ?? []} names={names} listGrants={listsByKey.get(c.id)} lists={lists} />
                </TableCell>
                <TableCell className="min-w-28 whitespace-normal text-muted-foreground">
                  {c.last_used_at ? formatDate(c.last_used_at, true) : t({ id: "connections.never", message: "Never" })}
                </TableCell>
                <TableCell className="text-right">
                  <DisconnectButton c={c} />
                </TableCell>
              </TableRow>
            ))}
            {connections.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="py-6 text-center whitespace-normal text-muted-foreground">
                  {t({ id: "connections.none", message: "No assistant connected yet." })}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {footer}
    </Section>
  );
}
