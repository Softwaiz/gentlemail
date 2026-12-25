import type { AccessTargets, AccessValue, ListAccessValue } from "@/app/components/connections/key-dialog";
import type { Grant, ListGrant } from "@/lib/apikeys";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/* What a key or a connected assistant may reach, in a few lines. */

export const grantKey = (g: Grant) => (g.target_type === "all" ? "all" : `${g.target_type}:${g.target_id}`);
export const grantValue = (grants: Grant[]): AccessValue =>
  Object.fromEntries(grants.map((g) => [grantKey(g), { read: !!g.can_read, organize: !!g.can_organize, send: !!g.can_send, contacts_read: !!g.can_contacts_read, contacts_write: !!g.can_contacts_write }]));

/** What each grant target is called, by grantKey(): "domain:<id>" → "All of example.com", "mailbox:<id>" → its address. */
export const targetNames = (targets: AccessTargets) =>
  new Map<string, string>([
    ...targets.domains.map((d) => [`domain:${d.id}`, t({ id: "access.all_of", message: `All of ${d.name}` })] as const),
    ...targets.mailboxes.map((m) => [`mailbox:${m.id}`, m.address] as const),
  ]);

/** "all" | "list:<id>" → its Lists permissions, as the key dialog takes them. */
export const listGrantValue = (grants: ListGrant[]): ListAccessValue =>
  Object.fromEntries(grants.map((g) => [g.list_id ? `list:${g.list_id}` : "all", { read: !!g.can_read, write: !!g.can_write }]));

/**
 * One line per grant, broadest first: "All mailboxes · read, organize, send", then the lists: "All lists · read,
 * write". `lists` names the lists by id.
 */
export function AccessSummary({
  grants,
  names,
  listGrants = [],
  lists,
  campaigns = false,
}: {
  grants: Grant[];
  names: Map<string, string>;
  listGrants?: ListGrant[];
  lists?: Map<string, string>;
  /** The Campaigns permission (API keys). */
  campaigns?: boolean;
}) {
  const order = { all: 0, domain: 1, mailbox: 2 } as const;
  const name = (g: Grant) =>
    g.target_type === "all"
      ? t({ id: "access.all", message: "All mailboxes" })
      : (names.get(grantKey(g)) ??
        (g.target_type === "domain"
          ? t({ id: "access.removed_domain", message: "a removed domain" })
          : t({ id: "access.deleted_mailbox", message: "a deleted mailbox" })));
  const lines = [
    ...[...grants]
      .sort((a, b) => order[a.target_type] - order[b.target_type])
      .map((g) => ({
        key: grantKey(g),
        name: name(g),
        broad: g.target_type !== "mailbox",
        perms: [
          g.can_read && t({ id: "access.read", message: "read" }),
          g.can_organize && t({ id: "access.organize", message: "organize" }),
          g.can_send && t({ id: "access.send", message: "send" }),
          g.can_contacts_read && t({ id: "access.contacts_read", message: "see contacts" }),
          g.can_contacts_write && t({ id: "access.contacts_write", message: "edit contacts" }),
        ],
      })),
    ...[...listGrants]
      .sort((a, b) => Number(!!a.list_id) - Number(!!b.list_id))
      .map((g) => ({
        key: `list:${g.list_id}`,
        name: g.list_id
          ? (lists?.get(g.list_id) ?? t({ id: "access.deleted_list", message: "a deleted list" }))
          : t({ id: "access.all_lists", message: "All lists" }),
        broad: !g.list_id,
        perms: [g.can_read && t({ id: "access.read", message: "read" }), g.can_write && t({ id: "access.write", message: "write" })],
      })),
    ...(campaigns ? [{ key: "campaigns", name: t({ id: "access.campaigns", message: "Campaigns" }), broad: true, perms: [t({ id: "access.drafts_tests", message: "drafts and tests" })] }] : []),
  ];
  if (!lines.length) return <span className="text-muted-foreground">{t({ id: "access.none", message: "No access" })}</span>;
  const shown = lines.slice(0, 3);
  return (
    <ul className="grid gap-0.5">
      {shown.map((l) => (
        <li key={l.key} className="text-[13px]">
          <span className={cn(l.broad && "font-medium")}>{l.name}</span>
          <span className="text-muted-foreground">
            {" · "}
            {l.perms.filter(Boolean).join(", ")}
          </span>
        </li>
      ))}
      {lines.length > shown.length && <li className="text-xs text-muted-foreground">{t({ id: "access.more", message: `+${lines.length - shown.length} more` })}</li>}
    </ul>
  );
}
