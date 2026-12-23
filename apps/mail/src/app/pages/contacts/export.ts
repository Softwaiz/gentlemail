import type { RequestInfo } from "rwsdk/worker";
import { ContactQuery } from "@/data/contacts/query";
import { csvContact, csvTitles, vcard } from "@/lib/contacts/files";
import { MailboxQuery } from "@/data/mailboxes/query";

const SIZE = 200;
const TYPES = { csv: "text/csv; charset=utf-8", vcf: "text/vcard; charset=utf-8" };

/** A mailbox's contacts as a file, for someone who can open it. Written as it's read, so a long list never sits in memory. */
export const exportContacts =
  (format: "csv" | "vcf") =>
  async ({ ctx, params, request }: RequestInfo) => {
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    const user = ctx.user!;
    const mailbox = await MailboxQuery.getFor(user, params.mailboxId);
    if (!mailbox) return new Response("Not found", { status: 404 });
    const most = format === "csv" ? await ContactQuery.mostAddresses(mailbox.id) : 0;
    const encoder = new TextEncoder();
    let after = "";
    let started = format === "vcf";
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (!started) {
          started = true;
          return controller.enqueue(encoder.encode(csvTitles(most)));
        }
        try {
          const found = await ContactQuery.toExport(user, mailbox.id, after, SIZE);
          if (!found.length) return controller.close();
          after = found.at(-1)!.id;
          const people = found.map((c) => ({ ...c, emails: c.emails.split(", ").filter(Boolean) }));
          controller.enqueue(encoder.encode(people.map((p) => (format === "csv" ? csvContact(p, most) : vcard(p))).join("")));
        } catch (e) {
          controller.error(e);
        }
      },
    });
    const name = mailbox.address.replace(/[^a-zA-Z0-9_-]+/g, "-");
    return new Response(body, {
      headers: { "Content-Type": TYPES[format], "Content-Disposition": `attachment; filename="contacts-${name}.${format}"`, "Cache-Control": "private, no-store" },
    });
  };
