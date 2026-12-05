"use client";

import { useEffect, useRef } from "react";

type TurnstileApi = { render: (el: HTMLElement, opts: Record<string, unknown>) => string; remove: (id: string) => void };
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<TurnstileApi> | null = null;

function load(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile missing")));
    s.onerror = reject;
    document.head.appendChild(s);
  });
  return loading;
}

/**
 * Cloudflare Turnstile, drawn once the page is live (never during hydration, which would wipe its frame). It puts a
 * hidden `cf-turnstile-response` field in the form around it.
 */
export function TurnstileWidget({ siteKey, language }: { siteKey: string; language: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let id: string | undefined;
    let gone = false;
    load()
      .then((api) => {
        if (!gone && box.current) id = api.render(box.current, { sitekey: siteKey, theme: "auto", language, size: "flexible" });
      })
      .catch(() => {});
    return () => {
      gone = true;
      if (id) window.turnstile?.remove(id);
    };
  }, [siteKey, language]);
  return <div ref={box} className="min-h-[65px]" />;
}
