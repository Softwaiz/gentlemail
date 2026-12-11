"use client";

import { motion, useReducedMotion } from "motion/react";
import * as React from "react";
import { Input, type InputVariant } from "@/app/components/ui/input";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/app/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/**
 * A password field with a show/hide button on the right. The text is hidden again when the
 * form is sent, so password managers still see a password field. Without JavaScript it is
 * a plain password field.
 */
export function PasswordInput({
  className,
  kind = "password",
  ...props
}: Omit<React.ComponentProps<"input">, "type"> & { /** What the field holds, for the button's label. */ kind?: "password" | "token"; variant?: InputVariant }) {
  const [visible, setVisible] = React.useState(false);
  const ref = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const hide = () => {
      if (ref.current) ref.current.type = "password";
      setVisible(false);
    };
    form.addEventListener("submit", hide);
    return () => form.removeEventListener("submit", hide);
  }, []);

  const toggle = () => {
    const input = ref.current;
    const focused = input && document.activeElement === input;
    const start = input?.selectionStart ?? null;
    const end = input?.selectionEnd ?? null;
    setVisible((v) => !v);
    // Keep the caret where it was when toggling while typing.
    if (focused) {
      requestAnimationFrame(() => {
        input.focus();
        if (start !== null && end !== null) input.setSelectionRange(start, end);
      });
    }
  };

  // Whole sentences per case, never glued words: other languages order them differently.
  const show = kind === "token" ? t({ id: "password.show_token", message: "Show setup token" }) : t({ id: "password.show", message: "Show password" });
  const label = visible
    ? kind === "token"
      ? t({ id: "password.hide_token", message: "Hide setup token" })
      : t({ id: "password.hide", message: "Hide password" })
    : show;
  return (
    <div className="relative" data-visible={visible}>
      <Input ref={ref} type={visible ? "text" : "password"} className={cn("pr-10", className)} {...props} />
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={show}
              aria-pressed={visible}
              aria-controls={props.id}
              // Keeps focus in the field when clicked, so typing can go on.
              onMouseDown={(e) => document.activeElement === ref.current && e.preventDefault()}
              onClick={toggle}
              className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-r-md text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <BlinkingEye off={visible} cut={props.variant === "inset" ? "var(--field)" : "var(--card)"} />
            </button>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </div>
  );
}

/**
 * One eye for both states. Showing the text: it blinks and a slash draws itself across. Hiding it: it
 * blinks again and the slash goes back the way it came. With reduced motion the slash is just there or not.
 */
function BlinkingEye({ off, cut }: { off: boolean; cut: string }) {
  const still = useReducedMotion();
  const first = React.useRef(true);
  React.useEffect(() => {
    first.current = false;
  }, []);
  const slash = { duration: still ? 0 : 0.32, ease: [0.22, 1, 0.36, 1] as const, delay: still ? 0 : 0.1 };
  const line = { initial: false, animate: { pathLength: off ? 1 : 0, opacity: off ? 1 : 0 }, transition: { ...slash, opacity: { duration: still ? 0 : 0.06, delay: still ? 0 : off ? 0.1 : 0.34 } } };
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-[18px] overflow-visible">
      <motion.g
        key={off ? "off" : "on"}
        initial={false}
        animate={still || first.current ? { scaleY: 1 } : { scaleY: [1, 0.08, 1] }}
        transition={{ duration: 0.34, times: [0, 0.4, 1], ease: "easeInOut" }}
        style={{ transformBox: "view-box", transformOrigin: "50% 50%" }}
      >
        {/* Lucide's eye. */}
        <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
        <circle cx="12" cy="12" r="3" />
      </motion.g>
      {/* The field's colour under the slash, so it cuts the eye instead of only crossing it. */}
      <motion.path d="M4.6 2.4 L21.4 19.2" stroke={cut} strokeWidth={2.5} {...line} />
      <motion.path d="M3 3 L21 21" {...line} />
    </svg>
  );
}
