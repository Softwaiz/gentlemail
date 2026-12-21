import { disconnectAssistantAction } from "@/app/actions/connections";
import { ConfirmAction } from "@/app/components/action-form";
import { AccessSummary } from "@/app/components/connections/access-summary";
import { TabHeading, itemCard } from "@/app/components/bottom-bar";
import { CopyButton } from "@/app/components/copy-button";
import { EmptyState, NoAssistantArt } from "@/app/components/empty-state";
import { Section } from "@/app/components/section";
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
          <EmptyState
            art={<NoAssistantArt />}
            title={t({ id: "connections.none", message: "No assistant connected yet." })}
            hint={t({
              id: "connections.none_hint",
              message: "Add the address above to Claude, ChatGPT or another assistant, then sign in from it. It shows up here, with what it can reach.",
            })}
          />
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
      raised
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
        <div className="flex items-center gap-3 rounded-xl bg-field py-2 pr-2 pl-4">
          <span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={mcpUrl}>
            {mcpUrl}
          </span>
          <CopyButton text={mcpUrl} className="shrink-0" />
        </div>
        {connections.length === 0 ? (
          <EmptyState
            className="py-6"
            art={<NoAssistantArt />}
            title={t({ id: "connections.none", message: "No assistant connected yet." })}
            hint={t({
              id: "connections.none_hint",
              message: "Add the address above to Claude, ChatGPT or another assistant, then sign in from it. It shows up here, with what it can reach.",
            })}
          />
        ) : (
        <Table pin={1}>
          <TableHeader>
            <TableRow>
              <TableHead>{t({ id: "connections.assistant", message: "Assistant" })}</TableHead>
              <TableHead>{t({ id: "connections.access", message: "Access" })}</TableHead>
              <TableHead>{t({ id: "connections.last_used", message: "Last used" })}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {connections.map((c) => (
              <TableRow key={c.id}>
                <TableCell className="min-w-32 whitespace-normal">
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
          </TableBody>
        </Table>
        )}
      </div>
      {footer}
    </Section>
  );
}
