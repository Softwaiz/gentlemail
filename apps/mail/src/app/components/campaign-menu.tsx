"use client";

import { Copy, EllipsisVertical, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { deleteCampaignAction, duplicateCampaignAction } from "@/app/actions/campaigns";
import { FormError, useServerAction } from "@/app/components/action-form";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/app/components/ui/alert-dialog";
import { Button } from "@/app/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/app/components/ui/dropdown-menu";
import { Hint } from "@/app/components/ui/tooltip";
import { t } from "@lingui/core/macro";

/**
 * A campaign's other actions, behind ⋮ next to its main button: Duplicate, and Delete (red, confirmed). As in
 * ListMenu, the confirmation opens once the menu has closed, and gives focus back to ⋮.
 */
export function CampaignMenu({ id, name, canDelete }: { id: string; name: string; canDelete: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const chosen = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const duplicate = useServerAction(duplicateCampaignAction, { toastErrors: true });
  const remove = useServerAction(deleteCampaignAction, { onSuccess: () => setConfirm(false) });
  const more = t({ id: "campaigns.more_actions", message: "More actions" });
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
            if (chosen.current) setConfirm(true);
            chosen.current = false;
          }}
        >
          <DropdownMenuItem disabled={duplicate.pending} onSelect={() => duplicate.run(id)}>
            <Copy />
            {t({ id: "campaigns.duplicate", message: "Duplicate" })}
          </DropdownMenuItem>
          {canDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => (chosen.current = true)}>
                <Trash2 />
                {t({ id: "campaigns.delete_menu", message: "Delete…" })}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog
        open={confirm}
        onOpenChange={(o) => {
          setConfirm(o);
          if (!o) requestAnimationFrame(() => button.current?.focus());
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t({ id: "campaigns.delete_title", message: `Delete ${name}?` })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t({ id: "campaigns.delete_body", message: "The campaign and what it records about who got it go. Replies already received stay in their mailbox." })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <FormError error={remove.error} />
          <AlertDialogFooter>
            <AlertDialogCancel>{t({ id: "common.cancel", message: "Cancel" })}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.pending}
              onClick={(e) => {
                e.preventDefault();
                remove.run(id);
              }}
            >
              {remove.pending ? t({ id: "common.working", message: "Working…" }) : t({ id: "campaigns.delete", message: "Delete campaign" })}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
