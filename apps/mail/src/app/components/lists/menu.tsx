"use client";

import { Download, EllipsisVertical, Settings2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { updateListAction } from "@/app/actions/lists";
import { FormDialog } from "@/app/components/action-form";
import { CsvImport } from "@/app/components/lists/csv";
import { Button } from "@/app/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/app/components/ui/dropdown-menu";
import { Hint } from "@/app/components/ui/tooltip";
import type { ListField } from "@/lib/lists";
import { t } from "@lingui/core/macro";

/**
 * A list's other actions, behind ⋮ next to its main button: import, export, settings. The dialogs live outside the
 * menu, and the chosen one opens only once the menu has closed and given focus back to ⋮: the dialog then takes
 * focus. A dialog gives focus back to its own trigger when it closes, and these have none, so closing one focuses
 * ⋮ here. Not modal, so the menu never leaves the page blocked. ⋮ has the corners of the button next to it
 * (`rounded-md`), not the circle icon buttons have on their own.
 */
export function ListMenu({ listId, listName, fields, settings }: {
  listId: string;
  listName: string;
  fields: ListField[];
  /** The settings form's fields, drawn on the server. */
  settings: React.ReactNode;
}) {
  type Dialog = "import" | "settings";
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const chosen = useRef<Dialog | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const change = (which: Dialog) => (o: boolean) => {
    setDialog(o ? which : null);
    if (!o) requestAnimationFrame(() => button.current?.focus());
  };
  const more = t({ id: "lists.more_actions", message: "More actions" });
  return (
    <>
      <DropdownMenu modal={false}>
        <Hint label={more}>
          <DropdownMenuTrigger asChild>
            <Button ref={button} variant="outline" size="icon" aria-label={more} className="shrink-0 rounded-md">
              <EllipsisVertical />
            </Button>
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent
          align="end"
          className="min-w-48"
          onCloseAutoFocus={() => {
            if (chosen.current) setDialog(chosen.current);
            chosen.current = null;
          }}
        >
          <DropdownMenuItem onSelect={() => (chosen.current = "import")}>
            <Upload />
            {t({ id: "csv.import_menu", message: "Import CSV…" })}
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={`/lists/${listId}/export.csv`} download>
              <Download />
              {t({ id: "csv.export_menu", message: "Export CSV" })}
            </a>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => (chosen.current = "settings")}>
            <Settings2 />
            {t({ id: "lists.settings_menu", message: "Settings…" })}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <CsvImport listId={listId} fields={fields} open={dialog === "import"} onOpenChange={change("import")} />
      <FormDialog
        open={dialog === "settings"}
        onOpenChange={change("settings")}
        title={t({ id: "lists.settings_title", message: `${listName} settings` })}
        action={updateListAction}
        submitLabel={t({ id: "lists.save", message: "Save" })}
        wide
      >
        {settings}
      </FormDialog>
    </>
  );
}
