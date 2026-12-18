import { tableCard } from "@/app/components/bottom-bar";
import { CopyButton } from "@/app/components/copy-button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/components/ui/table";
import type { DnsRecord } from "@/lib/senders";
import { t } from "@lingui/core/macro";

const recordStatus = (s: DnsRecord["status"]) =>
  s === "ok" ? (
    <span className="text-foreground">{t({ id: "senders.record_ok", message: "Found" })}</span>
  ) : s === "failed" ? (
    <span className="text-destructive">{t({ id: "senders.record_failed", message: "Not found" })}</span>
  ) : s === "recommended" ? (
    <span className="text-muted-foreground">{t({ id: "senders.record_recommended", message: "Recommended" })}</span>
  ) : (
    <span className="text-muted-foreground">{t({ id: "senders.record_pending", message: "Waiting" })}</span>
  );

const recordPurpose = (k: DnsRecord["kind"]) =>
  ({
    dkim: t({ id: "senders.purpose_dkim", message: "DKIM: signs the mail" }),
    mail_from_mx: t({ id: "senders.purpose_mx", message: "MAIL FROM: receives bounces" }),
    mail_from_spf: t({ id: "senders.purpose_spf", message: "SPF: allows SES to send" }),
    dmarc: t({ id: "senders.purpose_dmarc", message: "DMARC: asked for by Gmail and Yahoo" }),
  })[k];

/** A sender's DNS records, each with Copy for its name and value. A table on every screen; it scrolls sideways on phones. */
export function DnsRecords({ records }: { records: DnsRecord[] }) {
  const copy = "h-7 px-2 text-xs";
  return (
    <div className={tableCard}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t({ id: "senders.record_type", message: "Type" })}</TableHead>
            <TableHead>{t({ id: "senders.record_name", message: "Name" })}</TableHead>
            <TableHead>{t({ id: "senders.record_value", message: "Value" })}</TableHead>
            <TableHead>{t({ id: "senders.record_status", message: "Status" })}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {records.map((r) => (
            <TableRow key={`${r.kind}-${r.name}-${r.value}`}>
              <TableCell className="align-top">
                <div className="font-mono text-xs font-medium">{r.type}</div>
                <div className="mt-0.5 text-xs whitespace-nowrap text-muted-foreground">{recordPurpose(r.kind)}</div>
              </TableCell>
              <TableCell className="min-w-56 align-top whitespace-normal">
                <div className="flex items-start gap-2">
                  <code className="min-w-0 flex-1 font-mono text-xs [overflow-wrap:anywhere]">{r.name}</code>
                  <CopyButton text={r.name} className={copy} />
                </div>
              </TableCell>
              <TableCell className="min-w-56 align-top whitespace-normal">
                <div className="flex items-start gap-2">
                  <code className="min-w-0 flex-1 font-mono text-xs [overflow-wrap:anywhere]">{r.value}</code>
                  <CopyButton text={r.value} className={copy} />
                </div>
              </TableCell>
              <TableCell className="align-top text-xs">{recordStatus(r.status)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
