import { disconnectAssistantAction } from "@/app/actions/connections";
import { ConfirmAction } from "@/app/components/action-form";
import { AccessSummary } from "@/app/components/access-summary";
import { Code } from "@/app/components/code-samples";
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
  const byKey = new Map<string, Grant[]>();
  for (const g of grants) {
    const list = byKey.get(g.key_id);
    if (list) list.push(g);
    else byKey.set(g.key_id, [g]);
  }
  const listsByKey = new Map<string, ListGrant[]>();
  for (const g of listGrants) {
    const list = listsByKey.get(g.key_id);
    if (list) list.push(g);
    else listsByKey.set(g.key_id, [g]);
  }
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
