"use client";

import { Download, EllipsisVertical, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { ImportContacts } from "@/app/components/contacts/import";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/app/components/ui/dropdown-menu";
import { IconButton } from "@/app/components/ui/icon-button";
import { t } from "@lingui/core/macro";

/**
 * ⋮ next to New contact: bring people from a file, or take them out as one. The dialog opens once the menu has closed,
 * and gives the focus back to ⋮.
 */
export function ContactsMenu({ mailboxId, empty }: { mailboxId: string; /** Nobody to export. */ empty: boolean }) {
  const [importing, setImporting] = useState(false);
  const chosen = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const label = t({ id: "contacts.more_actions", message: "Import and export" });
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <IconButton ref={button} label={label} className="data-[state=open]:bg-foreground/10 data-[state=open]:text-foreground">
            <EllipsisVertical />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-52"
          onCloseAutoFocus={() => {
            if (chosen.current) setImporting(true);
            chosen.current = false;
          }}
        >
          <DropdownMenuItem onSelect={() => (chosen.current = true)}>
            <Upload /> {t({ id: "contacts.import_menu", message: "Import contacts…" })}
          </DropdownMenuItem>
          {!empty && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <a href={`/mb/${mailboxId}/contacts/export.vcf`} download>
                  <Download /> {t({ id: "contacts.export_vcard", message: "Export as vCard" })}
                </a>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <a href={`/mb/${mailboxId}/contacts/export.csv`} download>
                  <Download /> {t({ id: "contacts.export_csv", message: "Export as CSV" })}
                </a>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ImportContacts
        mailboxId={mailboxId}
        open={importing}
        onOpenChange={(o) => {
          setImporting(o);
          if (!o) requestAnimationFrame(() => button.current?.focus());
        }}
      />
    </>
  );
}
