import { env } from "cloudflare:workers";

/*
 * Cloudflare Turnstile on the public subscribe page. Optional: with TURNSTILE_SITE_KEY (a var) and
 * TURNSTILE_SECRET_KEY (a secret) both set, a subscription needs a solved challenge; without them the page works
 * without it, and only the rate limits stand in the way of scripts.
 */

const vars = () => env as unknown as { TURNSTILE_SITE_KEY?: string; TURNSTILE_SECRET_KEY?: string };

/** The site key to draw the widget with, or null when Turnstile isn't set up. */
export const turnstileSiteKey = (): string | null => {
  const v = vars();
  return v.TURNSTILE_SITE_KEY && v.TURNSTILE_SECRET_KEY ? v.TURNSTILE_SITE_KEY : null;
};

/** Asks Cloudflare whether the token the widget gave is good. False on any doubt (no token, network error). */
export async function verifyTurnstile(token: string, ip: string | null): Promise<boolean> {
  const secret = vars().TURNSTILE_SECRET_KEY;
  if (!secret || !token) return false;
  const body = new FormData();
  body.set("secret", secret);
  body.set("response", token.slice(0, 2048));
  if (ip) body.set("remoteip", ip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    if (!res.ok) return false;
    return ((await res.json()) as { success?: boolean }).success === true;
  } catch {
    return false;
  }
}

/** The page's Content-Security-Policy, opened to Turnstile's script and frame. */
export function allowTurnstile(headers: Headers) {
  const csp = headers.get("Content-Security-Policy");
  if (!csp) return;
  const origin = "https://challenges.cloudflare.com";
  headers.set(
    "Content-Security-Policy",
    csp
      .replace(/script-src ([^;]*)/, `script-src $1 ${origin}`)
      .replace(/frame-src ([^;]*)/, `frame-src $1 ${origin}`)
      .replace(/default-src ([^;]*);/, `default-src $1; connect-src 'self' ${origin};`),
  );
}
