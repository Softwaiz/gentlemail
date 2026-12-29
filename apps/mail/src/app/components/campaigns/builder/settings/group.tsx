"use client";

import { X } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton } from "@/app/components/ui/icon-button";
import { t } from "@lingui/core/macro";

/** The right column's header: what's being set, and a way back to the whole email's settings. */
export function SettingsHeader({ icon, title, onClose }: { icon: ReactNode; title: string; onClose?: () => void }) {
  return (
    <div className="sticky top-0 z-10 flex h-14 items-center gap-2 bg-(--panel) px-4 [&_svg]:size-4">
      <span className="text-muted-foreground">{icon}</span>
      <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</h2>
      {onClose && (
        <IconButton label={t({ id: "builder.settings_close", message: "Back to the whole email" })} size="sm" onClick={onClose}>
          <X />
        </IconButton>
      )}
    </div>
  );
}

/** A group of settings with its title, as the app's settings are grouped. */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-3 px-4 py-4 [&+&]:border-t [&+&]:border-border/60">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}
