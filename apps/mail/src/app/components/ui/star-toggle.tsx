"use client"

import { Star } from "lucide-react"
import { motion } from "motion/react"
import { cn } from "@/lib/utils"
import { t } from "@lingui/core/macro"
import { IconButton } from "./icon-button"

/** The star of a conversation or a message: fills and jumps when set. */
export function StarToggle({ starred, onClick, className }: { starred: boolean; onClick: () => void; className?: string }) {
  return (
    <IconButton
      label={starred ? t({ id: "action.unstar", message: "Remove star" }) : t({ id: "action.star", message: "Star" })}
      aria-pressed={starred}
      onClick={onClick}
      className={className}
    >
      <motion.span animate={{ scale: starred ? [1, 1.35, 1] : 1 }} initial={false} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}>
        <Star className={cn("size-4 transition-colors", starred && "fill-violet text-violet")} />
      </motion.span>
    </IconButton>
  )
}
