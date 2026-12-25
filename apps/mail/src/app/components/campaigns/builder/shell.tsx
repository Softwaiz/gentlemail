"use client";

import { Check, ChevronLeft, Eye, Layers, LoaderCircle, Monitor, Plus, Redo2, Send, SlidersHorizontal, Smartphone, Undo2 } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import type { ReactNode } from "react";
import { Button } from "@/app/components/ui/button";
import { DropdownMenuItem } from "@/app/components/ui/dropdown-menu";
import { IconButton } from "@/app/components/ui/icon-button";
import { MoreMenu } from "@/app/components/ui/more-menu";
import { Segmented } from "@/app/components/ui/segmented";
import { Sheet } from "@/app/components/ui/popover-sheet";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/*
 * The email builder's frame (PRD 36, phase 2a; answer 20: the interface is ours, Puck is only the engine under it).
 * Three columns on a computer: what can be added and the layers on the left, the email in the middle, the settings
 * of what's selected on the right, under the builder's own top bar. On a phone: the email alone, a bar at the bottom,
 * and each panel in a sheet. Draws what it's given; what's in the panels comes from the caller.
 */

export type Device = "computer" | "phone";
export type SaveState = "saved" | "saving" | "unsaved" | "failed";
/** The panel open in a sheet on a phone. */
export type PhonePanel = "add" | "layers" | "settings" | null;

export type BuilderShellProps = {
  /** The campaign's name, and where Back and Done lead (the campaign's page). */
  name: string;
  back: string;
  saved: SaveState;
  /** Beside the save state: the mistakes count, once saved. */
  mistakes?: ReactNode;
  device: Device;
  onDevice: (device: Device) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onPreview: () => void;
  /** Hidden without it (nowhere to send from). */
  onTestSend?: () => void;
  /** The language whose words are being written, when the campaign has more than one (beside the devices). */
  languages?: ReactNode;
  /** The left column: Blocks and Layers. On a phone, Add and Layers open their halves in sheets. */
  blocks: ReactNode;
  layers: ReactNode;
  /** Which half the left column shows on a computer. */
  left: "blocks" | "layers";
  onLeft: (left: "blocks" | "layers") => void;
  /** The right column: settings of what's selected (or of the whole email). `settingsKey` changes with the selection. */
  settings: ReactNode;
  settingsTitle: string;
  settingsKey: string;
  /** The email. */
  canvas: ReactNode;
  phonePanel: PhonePanel;
  onPhonePanel: (panel: PhonePanel) => void;
};

const appear = { duration: 0.22, ease: [0.22, 1, 0.36, 1] } as const;

export function BuilderShell(p: BuilderShellProps) {
  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-dvh flex-col bg-frame text-foreground">
        <TopBar {...p} />
        <div className="flex min-h-0 flex-1 gap-2 px-2 pb-2 max-md:p-0">
          {/* Left: what can be added, and the layers. */}
          <aside aria-label={t({ id: "builder.left", message: "Blocks and layers" })} className="hidden w-[272px] shrink-0 flex-col overflow-hidden rounded-2xl bg-card [--panel:var(--card)] md:flex">
            <div className="flex shrink-0 items-center px-3 pt-3 pb-2">
              <Segmented
                label={t({ id: "builder.left_show", message: "Show" })}
                value={p.left}
                onChange={p.onLeft}
                className="w-full [&>button]:flex-1"
                options={[
                  { value: "blocks", label: t({ id: "builder.blocks", message: "Blocks" }), icon: <Plus /> },
                  { value: "layers", label: t({ id: "builder.layers", message: "Layers" }), icon: <Layers /> },
                ]}
              />
            </div>
            <Swap id={p.left} className="scrollbar-thin min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 pb-3">
              {p.left === "blocks" ? p.blocks : p.layers}
            </Swap>
          </aside>

          {/* The email, on the frame's own colour so its page colour reads as the email's. */}
          <main aria-label={t({ id: "builder.canvas", message: "The email" })} className="scrollbar-thin min-w-0 flex-1 overflow-auto rounded-2xl bg-[light-dark(#dfe0d8,#0a0e13)] max-md:rounded-none max-md:pb-20">
            {p.canvas}
          </main>

          {/* Right: settings of what's selected. */}
          <aside aria-label={p.settingsTitle} className="hidden w-[320px] shrink-0 flex-col overflow-hidden rounded-2xl bg-card [--panel:var(--card)] md:flex">
            <Swap id={p.settingsKey} className="scrollbar-thin min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
              {p.settings}
            </Swap>
          </aside>
        </div>
        <PhoneBar {...p} />
      </div>
    </MotionConfig>
  );
}

/** What a panel shows, changing: the old one fades out fast, the new one rises in. Nothing waits for it. */
function Swap({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("relative", className)}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div key={id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={appear}>
          {children}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function TopBar(p: BuilderShellProps) {
  const devices = (
    <Segmented
      label={t({ id: "builder.device", message: "See it on" })}
      value={p.device}
      onChange={p.onDevice}
      iconOnly
      options={[
        { value: "computer", label: t({ id: "builder.computer", message: "Computer" }), icon: <Monitor /> },
        { value: "phone", label: t({ id: "builder.phone", message: "Phone" }), icon: <Smartphone /> },
      ]}
    />
  );
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 px-3 max-md:h-12 max-md:gap-1 max-md:px-1.5">
      <IconButton label={t({ id: "builder.back", message: "Back to the campaign" })} href={p.back}>
        <ChevronLeft />
      </IconButton>
      <div className="min-w-0 flex-1 md:flex-none md:max-w-[28ch]">
        <h1 className="truncate text-sm font-semibold">{p.name}</h1>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <Saved state={p.saved} />
          </div>
          {p.mistakes}
        </div>
      </div>
      <div className="hidden flex-1 items-center justify-center gap-2 md:flex">
        {devices}
        {p.languages}
      </div>
      {p.languages && <div className="md:hidden">{p.languages}</div>}
      <div className="flex items-center gap-0.5">
        <IconButton label={t({ id: "builder.undo", message: "Undo" })} onClick={p.onUndo} disabled={!p.canUndo} className="disabled:pointer-events-none disabled:opacity-35">
          <Undo2 />
        </IconButton>
        <IconButton label={t({ id: "builder.redo", message: "Redo" })} onClick={p.onRedo} disabled={!p.canRedo} className="disabled:pointer-events-none disabled:opacity-35">
          <Redo2 />
        </IconButton>
      </div>
      <div className="hidden items-center gap-2 md:flex">
        <Button variant="outline" size="sm" onClick={p.onPreview}>
          <Eye /> {t({ id: "builder.preview", message: "Preview" })}
        </Button>
        {p.onTestSend && (
          <Button variant="outline" size="sm" onClick={p.onTestSend}>
            <Send /> {t({ id: "builder.test_send", message: "Send a test" })}
          </Button>
        )}
      </div>
      <div className="md:hidden">
        <MoreMenu label={t({ id: "builder.more", message: "More" })}>
          <DropdownMenuItem onSelect={p.onPreview}>
            <Eye /> {t({ id: "builder.preview", message: "Preview" })}
          </DropdownMenuItem>
          {p.onTestSend && (
            <DropdownMenuItem onSelect={p.onTestSend}>
              <Send /> {t({ id: "builder.test_send", message: "Send a test" })}
            </DropdownMenuItem>
          )}
        </MoreMenu>
      </div>
      <Button asChild variant="raised" size="sm" className="ml-1">
        <a href={p.back}>{t({ id: "builder.done", message: "Done" })}</a>
      </Button>
    </header>
  );
}

/** Saved, Saving… or not saved yet, under the name: it changes in place, never moving what's around it. */
function Saved({ state }: { state: SaveState }) {
  const text = {
    saved: t({ id: "builder.saved", message: "Saved" }),
    saving: t({ id: "builder.saving", message: "Saving…" }),
    unsaved: t({ id: "builder.unsaved", message: "Not saved yet" }),
    failed: t({ id: "builder.save_failed", message: "Couldn't save: trying again" }),
  }[state];
  return (
    <p role="status" className="relative h-4 text-xs text-muted-foreground">
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={state} className="absolute inset-0 flex items-center gap-1 whitespace-nowrap" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={{ duration: 0.18 }}>
          {state === "saving" ? (
            <LoaderCircle className="size-3 animate-spin" />
          ) : state === "saved" ? (
            <Check className="size-3" />
          ) : (
            <span className={cn("size-1.5 rounded-full", state === "failed" ? "bg-destructive" : "bg-amber-500")} />
          )}
          {text}
        </motion.span>
      </AnimatePresence>
    </p>
  );
}

/** On a phone: a bar at the bottom whose buttons open each panel in a sheet, and the device switch. */
function PhoneBar(p: BuilderShellProps) {
  const item = (panel: Exclude<PhonePanel, null>, label: string, icon: ReactNode) => (
    <motion.button
      type="button"
      whileTap={{ scale: 0.92 }}
      onClick={() => p.onPhonePanel(panel)}
      aria-expanded={p.phonePanel === panel}
      className="flex h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-violet aria-expanded:text-foreground [&_svg]:size-5"
    >
      {icon}
      {label}
    </motion.button>
  );
  const title = { add: t({ id: "builder.add", message: "Add" }), layers: t({ id: "builder.layers", message: "Layers" }), settings: p.settingsTitle };
  return (
    <>
      <nav aria-label={t({ id: "builder.phone_bar", message: "Builder" })} className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-1 bg-card px-2 pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_0_var(--color-border)] md:hidden">
        {item("add", title.add, <Plus />)}
        {item("layers", title.layers, <Layers />)}
        {item("settings", t({ id: "builder.settings", message: "Settings" }), <SlidersHorizontal />)}
        <div className="flex flex-1 justify-center">
          <Segmented
            label={t({ id: "builder.device", message: "See it on" })}
            value={p.device}
            onChange={p.onDevice}
            iconOnly
            size="sm"
            options={[
              { value: "computer", label: t({ id: "builder.computer", message: "Computer" }), icon: <Monitor /> },
              { value: "phone", label: t({ id: "builder.phone", message: "Phone" }), icon: <Smartphone /> },
            ]}
          />
        </div>
      </nav>
      <Sheet open={p.phonePanel !== null} onOpenChange={(open) => !open && p.onPhonePanel(null)} label={p.phonePanel ? title[p.phonePanel] : ""}>
        {/* Sticky headers inside take the sheet's colour. */}
        <div className="min-w-0 overflow-x-hidden px-4 pb-4 [--panel:light-dark(#ffffff,#1a222b)]">{p.phonePanel === "add" ? p.blocks : p.phonePanel === "layers" ? p.layers : p.settings}</div>
      </Sheet>
    </>
  );
}
