"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { t } from "@lingui/core/macro";

/** Copies `text`, then says Copied for two seconds. */
export function CopyButton({ text, className, variant = "outline" }: { text: string; className?: string; variant?: "outline" | "default" }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(id);
  }, [copied]);
  return (
    <Button type="button" variant={variant} className={className} onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true))}>
      {copied ? <Check /> : <Copy />} {copied ? t({ id: "common.copied", message: "Copied" }) : t({ id: "common.copy", message: "Copy" })}
    </Button>
  );
}
