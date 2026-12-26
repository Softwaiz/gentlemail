"use client";

import { Layers, Monitor, Plus, SlidersHorizontal, Smartphone } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import type { ReactNode } from "react";
import { Segmented } from "@/app/components/ui/segmented";
import { Sheet } from "@/app/components/ui/popover-sheet";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";
import { Canvas } from "./canvas";
import { useBuilder, useBuilderActions } from "./context";
import { BlocksPanel, LayersPanel, blockName, describeItem } from "./panels";
import { SettingsPanel } from "./settings";
import { type PhonePanel, selectedItem } from "./store";
import { TopBar } from "./top-bar";

/*
 * The email builder's frame (PRD 36, phase 2a; answer 20: the interface is ours, Puck is only the engine under it).
 * Three columns on a computer: what can be added and the layers on the left, the email in the middle, the settings
 * of what's selected on the right, under the builder's own top bar. On a phone: the email alone, a bar at the bottom,
 * and each panel in a sheet. It only places the parts: each reads what it shows.
 */

const appear = { duration: 0.22, ease: [0.22, 1, 0.36, 1] } as const;

/** What the settings are about: a block, or the whole email. Its id and kind only: the frame isn't drawn again for each letter typed in it. */
function useSettingsOf() {
  const id = useBuilder((s) => selectedItem(s)?.props.id ?? null);
  const kind = useBuilder((s) => {
    const item = selectedItem(s);
    return item && describeItem(item).kind;
  });
  return { id, title: kind ? blockName(kind) : t({ id: "builder.whole_email", message: "The whole email" }) };
}

export function BuilderShell() {
  const left = useBuilder((s) => s.left);
  const { setLeft } = useBuilderActions();
  const settings = useSettingsOf();
  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-dvh flex-col bg-frame text-foreground">
        <TopBar />
        <div className="flex min-h-0 flex-1 gap-2 px-2 pb-2 max-md:p-0">
          {/* Left: what can be added, and the layers. */}
          <aside aria-label={t({ id: "builder.left", message: "Blocks and layers" })} className="hidden w-[272px] shrink-0 flex-col overflow-hidden rounded-2xl bg-card [--panel:var(--card)] md:flex">
            <div className="flex shrink-0 items-center px-3 pt-3 pb-2">
              <Segmented
                label={t({ id: "builder.left_show", message: "Show" })}
                value={left}
                onChange={setLeft}
                className="w-full [&>button]:flex-1"
                options={[
                  { value: "blocks", label: t({ id: "builder.blocks", message: "Blocks" }), icon: <Plus /> },
                  { value: "layers", label: t({ id: "builder.layers", message: "Layers" }), icon: <Layers /> },
                ]}
              />
            </div>
            <Swap id={left} className="scrollbar-thin min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 pb-3">
              {left === "blocks" ? <BlocksPanel /> : <LayersPanel />}
            </Swap>
          </aside>

          {/* The email, on the frame's own colour so its page colour reads as the email's. */}
          <main aria-label={t({ id: "builder.canvas", message: "The email" })} className="scrollbar-thin min-w-0 flex-1 overflow-auto rounded-2xl bg-[light-dark(#dfe0d8,#0a0e13)] max-md:rounded-none max-md:pb-20">
            <Canvas />
          </main>

          {/* Right: settings of what's selected. */}
          <aside aria-label={settings.title} className="hidden w-[320px] shrink-0 flex-col overflow-hidden rounded-2xl bg-card [--panel:var(--card)] md:flex">
            <Swap id={settings.id ?? "email"} className="scrollbar-thin min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
              <SettingsPanel id={settings.id} />
            </Swap>
          </aside>
        </div>
        <PhoneBar />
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

/** On a phone: a bar at the bottom whose buttons open each panel in a sheet, and the device switch. */
function PhoneBar() {
  const phonePanel = useBuilder((s) => s.phonePanel);
  const device = useBuilder((s) => s.device);
  const { setPhonePanel, setDevice } = useBuilderActions();
  const settings = useSettingsOf();
  const item = (panel: Exclude<PhonePanel, null>, label: string, icon: ReactNode) => (
    <motion.button
      type="button"
      whileTap={{ scale: 0.92 }}
      onClick={() => setPhonePanel(panel)}
      aria-expanded={phonePanel === panel}
      className="flex h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-violet aria-expanded:text-foreground [&_svg]:size-5"
    >
      {icon}
      {label}
    </motion.button>
  );
  const title = { add: t({ id: "builder.add", message: "Add" }), layers: t({ id: "builder.layers", message: "Layers" }), settings: settings.title };
  return (
    <>
      <nav aria-label={t({ id: "builder.phone_bar", message: "Builder" })} className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-1 bg-card px-2 pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_0_var(--color-border)] md:hidden">
        {item("add", title.add, <Plus />)}
        {item("layers", title.layers, <Layers />)}
        {item("settings", t({ id: "builder.settings", message: "Settings" }), <SlidersHorizontal />)}
        <div className="flex flex-1 justify-center">
          <Segmented
            label={t({ id: "builder.device", message: "See it on" })}
            value={device}
            onChange={setDevice}
            iconOnly
            size="sm"
            options={[
              { value: "computer", label: t({ id: "builder.computer", message: "Computer" }), icon: <Monitor /> },
              { value: "phone", label: t({ id: "builder.phone", message: "Phone" }), icon: <Smartphone /> },
            ]}
          />
        </div>
      </nav>
      <Sheet open={phonePanel !== null} onOpenChange={(open) => !open && setPhonePanel(null)} label={phonePanel ? title[phonePanel] : ""}>
        {/* Sticky headers inside take the sheet's colour. */}
        <div className="min-w-0 overflow-x-hidden px-4 pb-4 [--panel:light-dark(#ffffff,#1a222b)]">{phonePanel === "add" ? <BlocksPanel /> : phonePanel === "layers" ? <LayersPanel /> : <SettingsPanel key={settings.id} id={settings.id} />}</div>
      </Sheet>
    </>
  );
}
