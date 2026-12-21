import { initClient, initClientNavigation, navigate } from "rwsdk/client";
import { ZONE_COOKIE, validZone } from "@/lib/timezone";

/**
 * Tells the server this device's time zone, for the dates it writes. The sign-in page does it first, so mail
 * already opens with the right times; someone signed in since before, or who travelled, gets the page again once.
 */
function keepZone() {
  const zone = validZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const html = document.documentElement;
  if (!zone || html.dataset.tz === zone) return;
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${ZONE_COOKIE}=${zone}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  // Without cookies, the server would never know: leave the page as it is.
  if (!document.cookie.includes(`${ZONE_COOKIE}=${zone}`)) return;
  html.dataset.tz = zone;
  if (/^\/(mb|lists|campaigns|admin|account)(\/|$)/.test(location.pathname)) navigate(location.pathname + location.search, { history: "replace", info: { scrollToTop: false } });
}

// RedwoodSDK uses RSC RPC to emulate client side navigation.
// https://docs.rwsdk.com/guides/frontend/client-side-nav/
const { handleResponse, onHydrated } = initClientNavigation();
initClient({
  handleResponse,
  // A tab left open across an update can be sent a part of the page its old code doesn't have (a new or moved
  // file). Instead of going blank, it keeps the page as it is, waits until the new version answers, and reloads.
  onModuleNotFound: "reloadWhenReady",
  onHydrated: () => {
    onHydrated();
    keepZone();
  },
});
