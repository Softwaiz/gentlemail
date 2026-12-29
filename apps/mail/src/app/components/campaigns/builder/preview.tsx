"use client";

import { Monitor, Smartphone } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { t } from "@lingui/core/macro";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/app/components/ui/dialog";
import { Segmented } from "@/app/components/ui/segmented";
import { useBuilder, useBuilderActions, useBuilderProps } from "./context";
import { usePreviewHtml } from "./hooks/email";
import type { Device } from "./store";

/*
 * The email as people get it (PRD 36): no marks, no outlines, links that don't open, in a frame as wide as a computer's
 * reading pane or a phone. The width springs from one to the other, like the canvas's.
 */

const WIDTH: Record<Device, number> = { computer: 680, phone: 375 };

export function EmailPreview() {
  const { subject, initialDevice = "computer" } = useBuilderProps();
  const open = useBuilder((s) => s.previewing);
  const { setPreviewing } = useBuilderActions();
  const html = usePreviewHtml(open);
  // Its own device: looking at it on a phone leaves the canvas as it was.
  const [device, setDevice] = useState<Device>(initialDevice);
  return (
    <Dialog open={open} onOpenChange={setPreviewing}>
      <DialogContent className="grid-rows-[auto_minmax(0,1fr)] gap-3 p-4 sm:max-w-[760px] md:h-[calc(100dvh-4rem)] md:p-5">
        <DialogHeader className="flex-row flex-wrap items-center justify-between gap-3 pr-8 text-left">
          <div className="min-w-0">
            <DialogTitle>{t({ id: "builder.preview_title", message: "Preview" })}</DialogTitle>
            <DialogDescription className="truncate">{subject || t({ id: "builder.preview_no_subject", message: "No subject yet" })}</DialogDescription>
          </div>
          <Segmented
            size="sm"
            iconOnly
            label={t({ id: "builder.device", message: "See it on" })}
            value={device}
            onChange={setDevice}
            options={[
              { value: "computer", label: t({ id: "builder.computer", message: "Computer" }), icon: <Monitor /> },
              { value: "phone", label: t({ id: "builder.phone", message: "Phone" }), icon: <Smartphone /> },
            ]}
          />
        </DialogHeader>
        <div className="flex min-h-[60dvh] justify-center overflow-hidden rounded-xl bg-muted/60 p-3 md:min-h-0">
          <motion.div initial={false} animate={{ width: WIDTH[device] }} transition={{ type: "spring", duration: 0.36, bounce: 0.08 }} className="h-full max-w-full shrink-0">
            {/* sandbox="": nothing in it runs or opens, as in the campaign editor's preview. */}
            <iframe title={t({ id: "builder.preview_title", message: "Preview" })} sandbox="" srcDoc={html} className="block size-full min-h-[60dvh] rounded-lg border-0 bg-white md:min-h-0" />
          </motion.div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
