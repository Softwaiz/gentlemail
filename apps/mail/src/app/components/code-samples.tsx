"use client";

import { useEffect, useState } from "react";
import type { CodeLang, CodeTokens } from "@/lib/highlight";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

export type Flavor = "sdk" | "http";

export type Sample = {
  title: string;
  sdk: string;
  http: string;
  /** How the HTTP example is colored: a curl command (shellscript), or requests and headers (http, the default). */
  httpLang?: CodeLang;
  /** Filled in on the server by colorSamples(): the same code, colored. */
  sdkTokens?: CodeTokens;
  httpTokens?: CodeTokens;
  sdkNote?: React.ReactNode;
  httpNote?: React.ReactNode;
};

const STORAGE_KEY = "quick-reference";

/**
 * A block of code on a dark background. With `tokens` (from highlight() on the server) it's colored; the text is
 * the same either way, so copying it gives the code.
 */
export const Code = ({ children, tokens }: { children: string; tokens?: CodeTokens }) => (
  <pre className="scrollbar-thin overflow-x-auto rounded-xl bg-[#080b10] px-4 py-3.5 font-mono text-[12.5px] leading-relaxed text-[#e6edf3] [color-scheme:dark] dark:bg-black/45">
    {tokens
      ? tokens.map((line, i) => (
          <span key={i}>
            {i > 0 && "\n"}
            {line.map((tok, j) => (
              <span
                key={j}
                style={{
                  color: tok.color,
                  fontStyle: tok.fontStyle && tok.fontStyle & 1 ? "italic" : undefined,
                  fontWeight: tok.fontStyle && tok.fontStyle & 2 ? 600 : undefined,
                }}
              >
                {tok.content}
              </span>
            ))}
          </span>
        ))
      : children}
  </pre>
);

/*
 * The Quick reference on API & webhooks: the same examples with the JavaScript SDK or over
 * HTTP. One switch changes them all; the choice is remembered in this browser.
 */
export function CodeSamples({
  samples,
  intro,
}: {
  samples: Sample[];
  /** What to read before the samples: how to install the SDK, or the base URL and auth. */
  intro: Record<Flavor, React.ReactNode>;
}) {
  const [flavor, setFlavor] = useState<Flavor>("sdk");

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === "sdk" || saved === "http") setFlavor(saved);
    } catch {}
  }, []);

  const choose = (f: Flavor) => {
    setFlavor(f);
    try {
      localStorage.setItem(STORAGE_KEY, f);
    } catch {}
  };

  const options: { id: Flavor; label: string }[] = [
    { id: "sdk", label: t({ id: "code.sdk", message: "JavaScript SDK" }) },
    { id: "http", label: "HTTP" },
  ];

  return (
    <div className="grid gap-5 text-sm *:min-w-0">
      <div className="grid gap-3">
        <div role="group" aria-label={t({ id: "code.show_for", message: "Show examples for" })} className="inline-flex w-fit rounded-md border bg-muted/40 p-0.5">
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              aria-pressed={flavor === o.id}
              onClick={() => choose(o.id)}
              className={cn(
                "rounded-[calc(var(--radius)-2px)] px-3 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground",
                flavor === o.id && "bg-background text-foreground shadow-sm",
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
        <div className="text-muted-foreground">{intro[flavor]}</div>
      </div>

      {samples.map((s) => {
        const note = flavor === "sdk" ? s.sdkNote : s.httpNote;
        return (
          <div key={s.title}>
            <div className="mb-2 font-medium">{s.title}</div>
            {flavor === "sdk" ? <Code tokens={s.sdkTokens}>{s.sdk}</Code> : <Code tokens={s.httpTokens}>{s.http}</Code>}
            {note && <p className="mt-2 text-muted-foreground">{note}</p>}
          </div>
        );
      })}
    </div>
  );
}
