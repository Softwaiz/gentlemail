"use client";

import { Ban, Copy, EllipsisVertical, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { cancelCampaignAction } from "@/app/actions/campaign-sending";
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
 * A campaign's other actions, behind ⋮ next to its main button: Duplicate, Cancel sending and Delete (red, confirmed). As in
 * ListMenu, the confirmation opens once the menu has closed, and gives focus back to ⋮.
 */
export function CampaignMenu({ id, name, canDelete, canCancel = false }: { id: string; name: string; canDelete: boolean; canCancel?: boolean }) {
  type Confirm = "delete" | "cancel";
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const chosen = useRef<Confirm | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const duplicate = useServerAction(duplicateCampaignAction, { toastErrors: true });
  const remove = useServerAction(deleteCampaignAction, { onSuccess: () => setConfirm(null) });
  const cancel = useServerAction(cancelCampaignAction, { onSuccess: () => setConfirm(null) });
  const running = confirm === "cancel" ? cancel : remove;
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
            if (chosen.current) setConfirm(chosen.current);
            chosen.current = null;
          }}
        >
          <DropdownMenuItem disabled={duplicate.pending} onSelect={() => duplicate.run(id)}>
            <Copy />
            {t({ id: "campaigns.duplicate", message: "Duplicate" })}
          </DropdownMenuItem>
          {canCancel && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => (chosen.current = "cancel")}>
                <Ban />
                {t({ id: "campaigns.cancel_menu", message: "Cancel sending…" })}
              </DropdownMenuItem>
            </>
          )}
          {canDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => (chosen.current = "delete")}>
                <Trash2 />
                {t({ id: "campaigns.delete_menu", message: "Delete…" })}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog
        open={confirm !== null}
        onOpenChange={(o) => {
          if (!o) setConfirm(null);
          if (!o) requestAnimationFrame(() => button.current?.focus());
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === "cancel" ? t({ id: "campaigns.cancel_title", message: `Cancel ${name}?` }) : t({ id: "campaigns.delete_title", message: `Delete ${name}?` })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "cancel"
                ? t({ id: "campaigns.cancel_body", message: "People still waiting won't get it. Those it was already sent to keep it. This can't be undone; duplicate it to send again." })
                : t({ id: "campaigns.delete_body", message: "The campaign and what it records about who got it go. Replies already received stay in their mailbox." })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <FormError error={running.error} />
          <AlertDialogFooter>
            <AlertDialogCancel>{t({ id: "common.cancel", message: "Cancel" })}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={running.pending}
              onClick={(e) => {
                e.preventDefault();
                running.run(id);
              }}
            >
              {running.pending
                ? t({ id: "common.working", message: "Working…" })
                : confirm === "cancel"
                  ? t({ id: "campaigns.cancel", message: "Cancel sending" })
                  : t({ id: "campaigns.delete", message: "Delete campaign" })}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
