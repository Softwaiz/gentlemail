"use client";

import { ImagePlus, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useRef, useState } from "react";
import { removeHeaderImageAction, uploadHeaderImageAction } from "@/app/actions/campaigns";
import { ConfirmAction, FormError, useServerAction } from "@/app/components/action-form";
import { Button } from "@/app/components/ui/button";
import { headerImageUrl } from "@/lib/campaigns/render";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/*
 * A campaign's header image in the editor (PRD 16, item 19): choose a file, see it, Replace or Remove. It's stored
 * as soon as it's picked (uploadHeaderImageAction checks the type from the bytes, the size and the right again); the
 * rest of the editor is saved with Save. No name on the file input, so Save never posts the file.
 */

const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const LIMIT = 2 * 1024 * 1024;

export type HeaderImageProps = {
  campaignId: string;
  /** What the campaign holds: an uploaded image's id, an https address from before uploads, or ''. */
  image: string;
  /** Where the page shows it from (stories give a data: address). */
  src: string;
  editable: boolean;
};

/** The file as a data: address (the page's security policy allows no blob:), to show it while it uploads. */
const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

export function CampaignHeaderImage(p: HeaderImageProps) {
  const reduce = useReducedMotion();
  const file = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState({ image: p.image, src: p.src });
  const [local, setLocal] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The page drawn again (after Save) brings the recorded image.
  const [from, setFrom] = useState(p.image);
  if (from !== p.image) {
    setFrom(p.image);
    setShown({ image: p.image, src: p.src });
  }
  const upload = useServerAction(uploadHeaderImageAction, {
    onSuccess: (r) => {
      const image = r.data?.image ?? "";
      setShown({ image, src: headerImageUrl("", p.campaignId, image) });
      setLocal(null);
    },
  });
  const error = problem ?? upload.error;
  const legacy = /^https?:\/\//i.test(shown.image);
  const src = local ?? (legacy ? null : shown.src || null);
  const has = !!shown.image || !!local;

  const pick = async (chosen: File | undefined) => {
    setProblem(null);
    upload.setError(null);
    if (file.current) file.current.value = "";
    if (!chosen) return;
    if (!TYPES.includes(chosen.type)) return setProblem(t({ id: "campaigns.image_type", message: "Use a PNG, JPEG, GIF or WebP image." }));
    if (chosen.size > LIMIT) return setProblem(t({ id: "campaigns.image_size", message: "The header image can be at most 2 MB." }));
    try {
      setLocal(await readAsDataUrl(chosen));
    } catch {
      setLocal(null);
    }
    const data = new FormData();
    data.set("id", p.campaignId);
    data.set("image", chosen);
    upload.run(data);
  };
  // A refused upload leaves the image as it was.
  if (upload.error && local && !upload.pending) setLocal(null);

  const label = t({ id: "campaigns.header_image", message: "Header image" });
  return (
    <div className="grid gap-2" role="group" aria-label={label}>
      <span className="text-sm font-medium">{label}</span>
      <AnimatePresence mode="wait" initial={false}>
        {src ? (
          <motion.div
            key={src}
            initial={reduce ? false : { opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduce ? undefined : { opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="relative overflow-hidden rounded-md border bg-muted/40"
          >
            <img src={src} alt={t({ id: "campaigns.header_image_alt", message: "The campaign's header image" })} className="block max-h-56 w-full object-contain" />
            {upload.pending && (
              <div className="absolute inset-0 grid place-items-center bg-background/60 text-sm font-medium" aria-live="polite">
                <span className="flex items-center gap-2">
                  <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" /> {t({ id: "campaigns.image_uploading", message: "Uploading…" })}
                </span>
              </div>
            )}
          </motion.div>
        ) : legacy ? (
          <p key="legacy" className="rounded-md border bg-muted/40 px-3 py-2 text-sm break-all">
            <span className="block text-muted-foreground">{t({ id: "campaigns.image_from_address", message: "An image from a web address, chosen before uploads:" })}</span>
            {shown.image}
          </p>
        ) : p.editable ? (
          <motion.button
            key="empty"
            type="button"
            initial={false}
            onClick={() => file.current?.click()}
            className="grid place-items-center gap-1 rounded-md border border-dashed px-4 py-8 text-sm text-muted-foreground transition-colors hover:border-foreground/40 hover:bg-accent/40 hover:text-foreground focus-visible:outline-2 focus-visible:outline-violet"
          >
            <ImagePlus className="size-5" aria-hidden="true" />
            <span className="font-medium">{t({ id: "campaigns.image_choose", message: "Choose an image" })}</span>
          </motion.button>
        ) : (
          <p key="none" className="text-sm text-muted-foreground">{t({ id: "campaigns.image_none_yet", message: "No header image." })}</p>
        )}
      </AnimatePresence>
      {p.editable && (
        <div className="flex flex-wrap items-center gap-2">
          {has && (
            <Button type="button" variant="outline" size="sm" disabled={upload.pending} onClick={() => file.current?.click()}>
              <RefreshCw /> {t({ id: "campaigns.image_replace", message: "Replace" })}
            </Button>
          )}
          {shown.image && !upload.pending && (
            <ConfirmAction
              trigger={
                <Button type="button" variant="ghost-destructive" size="sm">
                  <Trash2 /> {t({ id: "campaigns.image_remove", message: "Remove" })}
                </Button>
              }
              title={t({ id: "campaigns.image_remove_title", message: "Remove the header image?" })}
              description={t({ id: "campaigns.image_remove_body", message: "The image is deleted. The campaign goes out without one unless you choose another." })}
              confirmLabel={t({ id: "campaigns.image_remove", message: "Remove" })}
              action={removeHeaderImageAction}
              args={[p.campaignId]}
              onDone={() => setShown({ image: "", src: "" })}
            />
          )}
          <span className={cn("text-xs text-muted-foreground")}>{t({ id: "campaigns.image_hint", message: "PNG, JPEG, GIF or WebP, up to 2 MB. Shown above the message, full width." })}</span>
          <input
            ref={file}
            type="file"
            accept={TYPES.join(",")}
            aria-label={label}
            className="hidden"
            onChange={(e) => pick(e.target.files?.[0])}
          />
        </div>
      )}
      <FormError error={error} />
    </div>
  );
}
