"use client";

import { Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { IconButton } from "@/app/components/ui/icon-button";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/*
 * The sidebar's top bar and its panel. On phones the menu button opens the panel as a
 * full-screen layer in the sidebar's ink (styles: .nav-panel in styles.css): it unrolls
 * from the top and its items arrive one after another. From md up the panel is simply
 * the sidebar, always shown, and the button is hidden.
 *
 * Closes on Escape, on the close button, and when a link inside it is followed (pages
 * change without a reload, so the menu would otherwise stay open).
 */
export function SidebarNav({
  brand,
  bar,
  children,
}: {
  /** Logo and name, linking home. Shown in the top bar and again at the top of the open menu. */
  brand: React.ReactNode;
  /** Phones: what the top bar shows instead of the logo (the open mailbox, to switch it). The logo is in the menu. */
  bar?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Escape in the mailbox switcher or the user menu closes only that.
      if (document.querySelector("[data-radix-popper-content-wrapper], [role='dialog'][data-state='open']")) return;
      setOpen(false);
    };
    // Capture on window runs before Radix's own Escape handling, while its popover is still there.
    window.addEventListener("keydown", onKey, true);
    document.documentElement.classList.add("nav-open"); // the page behind doesn't scroll
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.documentElement.classList.remove("nav-open");
    };
  }, [open]);

  return (
    <>
      <div className="flex items-center gap-2 md:px-3 md:pt-2 md:pb-3">
        <div className={cn("flex min-w-0 flex-1 max-md:pl-2", bar && "max-md:hidden")}>{brand}</div>
        {bar && <div className="flex min-w-0 flex-1 md:hidden">{bar}</div>}
        <IconButton hint={false} label={t({ id: "nav.open", message: "Open menu" })} aria-expanded={open} aria-controls="nav-panel" onClick={() => setOpen(true)} className="text-foreground md:hidden">
          <Menu className="size-5" />
        </IconButton>
      </div>

      <div
        id="nav-panel"
        className={cn("nav-panel scrollbar-thin flex flex-1 flex-col gap-1", open && "is-open")}
        role={open ? "dialog" : undefined}
        aria-modal={open || undefined}
        aria-label={open ? t({ id: "nav.menu", message: "Menu" }) : undefined}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a")) setOpen(false);
        }}
      >
        {/* Phones only: the open menu's own top bar, the close button where the menu button was. */}
        <div className="nav-item flex items-center gap-2 px-2 pt-1 pb-4 md:hidden" style={{ "--i": 0 } as React.CSSProperties}>
          <div className="flex flex-1">{brand}</div>
          <IconButton hint={false} label={t({ id: "nav.close", message: "Close menu" })} onClick={() => setOpen(false)} className="text-foreground">
            <X className="size-5" />
          </IconButton>
        </div>
        {children}
      </div>
    </>
  );
}
