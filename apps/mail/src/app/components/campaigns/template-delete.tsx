"use client";

import { X } from "lucide-react";
import { deleteTemplateAction } from "@/app/actions/campaigns";
import { ConfirmAction } from "@/app/components/action-form";
import { IconButton } from "@/app/components/ui/icon-button";
import { t } from "@lingui/core/macro";

/** Deleting a saved template from the list it's picked in (asked first): the click doesn't pick it. */
export function TemplateDelete({ id, name }: { id: string; name: string }) {
  return (
    <span onClick={(e) => e.preventDefault()} className="-my-1 -mr-1">
      <ConfirmAction
        trigger={
          <IconButton size="sm" danger label={t({ id: "campaigns.template_delete", message: "Delete this template" })}>
            <X />
          </IconButton>
        }
        title={t({ id: "campaigns.template_delete_title", message: `Delete the template ${name}?` })}
        description={t({ id: "campaigns.template_delete_hint", message: "It's no longer offered for new campaigns. Campaigns started from it keep their content." })}
        confirmLabel={t({ id: "campaigns.template_delete_confirm", message: "Delete template" })}
        action={deleteTemplateAction}
        args={[id]}
      />
    </span>
  );
}
