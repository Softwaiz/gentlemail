"use client";

import { BellRing, Laptop, Smartphone, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useState, useTransition } from "react";
import { navigate } from "rwsdk/client";
import { toast } from "sonner";
import { checkDevice, pushPublicKey, registerDevice, removeDevice, sendTestNotification, setDeviceActive } from "@/app/actions/notifications";
import { ActionButton, ActionSwitch } from "@/app/components/action-form";
import { Button } from "@/app/components/ui/button";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/*
 * The browser's side of notifications: the service worker (public/sw.js), this device's push
 * subscription, the unread count in the tab and on the app icon, and refreshing a list when mail comes.
 */

const SW_URL = "/sw.js";

/** What this browser can do: push, push once added to the Home Screen (iPhone, iPad), or nothing. */
export type PushSupport = "ok" | "install-first" | "unsupported";

export function pushSupport(): PushSupport {
  if (typeof window === "undefined") return "unsupported";
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (ios && !standalone) return "install-first";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  return "ok";
}

const fromB64url = (s: string) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

async function registration() {
  return navigator.serviceWorker.register(SW_URL, { scope: "/" });
}

async function currentSubscription() {
  if (pushSupport() !== "ok") return null;
  const reg = await navigator.serviceWorker.getRegistration("/");
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** Asks for permission, subscribes this browser and saves it on the server. Returns its device id. */
async function subscribe(): Promise<string | null> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return null;
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const key = fromB64url(await pushPublicKey());
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with another server key can't be reused.
  const sameKey = (s: PushSubscription) => {
    const k = s.options.applicationServerKey;
    return !!k && new Uint8Array(k).every((b, i) => b === key[i]);
  };
  if (sub && !sameKey(sub)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const r = await registerDevice(sub.toJSON());
  return r.ok ? r.id : null;
}

/**
 * What a visit does with this browser's subscription: asks the server whether it still has it for the
 * person signed in. Removed there (or someone else's): the browser unsubscribes, so the device stays
 * removed. Keys changed by the browser: saved. Returns the device's id when it's on.
 */
async function reconcile(sub: PushSubscription): Promise<string | null> {
  const state = await checkDevice(sub.toJSON());
  if (state.status === "unknown") {
    await sub.unsubscribe().catch(() => {});
    return null;
  }
  if (state.status === "stale") await registerDevice(sub.toJSON());
  return state.id;
}

/**
 * Signing out: the form carries this browser's subscription, so the server stops sending this
 * person's notifications here, and the browser unsubscribes. Without push, a plain sign out.
 */
async function signOut(form: HTMLFormElement) {
  try {
    const sub = await currentSubscription();
    if (sub) {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = "push_endpoint";
      input.value = sub.endpoint;
      form.appendChild(input);
      await sub.unsubscribe();
    }
  } catch {
    // Signing out never waits on notifications.
  }
  form.submit();
}

/** Signs out from the user menu. */
export function signOutNow() {
  const f = document.createElement("form");
  f.method = "post";
  f.action = "/logout";
  document.body.appendChild(f);
  void signOut(f);
}

/** A sign-out form (POST /logout) that also turns this device's notifications off. */
export function SignOutForm({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <form
      method="post"
      action="/logout"
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        void signOut(e.currentTarget);
      }}
    >
      {children}
    </form>
  );
}

/**
 * In every signed-in page (ShellView): keeps the service worker and this device's subscription up to
 * date, shows the unread count in the tab and on the app's icon, and draws a mail list again when a
 * notification says new mail came in. Renders nothing.
 */
export function PushSync({ unread, appName }: { unread: number; appName: string }) {
  useEffect(() => {
    document.title = unread > 0 ? `(${unread}) ${appName}` : appName;
    const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    (unread > 0 ? nav.setAppBadge?.(unread) : nav.clearAppBadge?.())?.catch(() => {});
  }, [unread, appName]);

  useEffect(() => {
    if (pushSupport() !== "ok") return;
    let cancelled = false;
    // Subscribed on this device: check the server still has it for this person (a read, most visits).
    (async () => {
      if (Notification.permission !== "granted") return;
      const reg = await registration();
      const sub = await reg.pushManager.getSubscription();
      if (sub && !cancelled) await reconcile(sub);
    })().catch(() => {});

    const onMessage = (e: MessageEvent) => {
      if (e.data?.type !== "gentlemail:new-mail") return;
      // A list of mail, untouched by the person: draw it again with the new message.
      const path = location.pathname;
      const el = document.activeElement as HTMLElement | null;
      const typing = !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
      // Messages ticked in the list: drawing it again would lose the selection.
      const selecting = !!document.querySelector('main [role="checkbox"][data-state="checked"]');
      const busy = typing || selecting;
      if (/^\/mb\/[^/]+\/(inbox|archive|spam|trash)$/.test(path) && !busy) navigate(location.pathname + location.search, { history: "replace" });
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener("message", onMessage);
    };
  }, []);
  return null;
}

export type DeviceView = { id: string; label: string; active: boolean; lastSentAt: string | null; lastError: string | null; createdAt: string };

const DeviceIcon = ({ label }: { label: string }) =>
  /Android|iPhone|iPad/.test(label) ? <Smartphone className="size-4 text-muted-foreground" /> : <Laptop className="size-4 text-muted-foreground" />;

/** How this device stands, given to the panel by stories; in the browser it's read from the device. */
export type DeviceStory = { support: PushSupport; here?: string; denied?: boolean };

/** This device (turn on, turn off, test) and the list of this person's devices. */
export function DevicesPanel({ devices, story }: { devices: DeviceView[]; story?: DeviceStory }) {
  const forced = story?.support;
  const [support, setSupport] = useState<PushSupport | null>(forced ?? null);
  const [here, setHere] = useState<string | null>(story?.here ?? null);
  const [denied, setDenied] = useState(story?.denied ?? false);
  // Until the browser says whether it's subscribed, neither button shows (no "Turn on" flashing by).
  const [checked, setChecked] = useState(!!forced);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (forced) return;
    const s = pushSupport();
    setSupport(s);
    if (s !== "ok") return;
    setDenied(Notification.permission === "denied");
    currentSubscription()
      .then(async (sub) => {
        if (!sub || Notification.permission !== "granted") return;
        setHere(await reconcile(sub));
      })
      .catch(() => {})
      .finally(() => setChecked(true));
  }, [forced]);

  const failed = () => toast.error(t({ id: "common.failed_connection", message: "That didn't work. Check your connection and try again." }));

  const turnOn = () =>
    start(async () => {
      try {
        const id = await subscribe();
        if (!id) {
          setDenied(Notification.permission === "denied");
          if (Notification.permission !== "denied") failed();
          return;
        }
        setHere(id);
        toast.success(t({ id: "notify.on_here", message: "Notifications are on for this device." }));
        await navigate(location.pathname + location.search, { history: "replace" });
      } catch {
        failed();
      }
    });

  const turnOff = () =>
    start(async () => {
      try {
        const sub = await currentSubscription();
        await sub?.unsubscribe();
        if (here) await removeDevice(here);
        setHere(null);
        toast.success(t({ id: "notify.off_here", message: "Notifications are off for this device." }));
        await navigate(location.pathname + location.search, { history: "replace" });
      } catch {
        failed();
      }
    });

  const hereOn = !!here && devices.some((d) => d.id === here);

  return (
    <div className="grid gap-5">
      <div className="rounded-xl bg-foreground/4 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">{t({ id: "notify.this_device", message: "This device" })}</p>
            <p className="text-sm text-muted-foreground">
              {support === null
                ? " "
                : support === "unsupported"
                  ? t({ id: "notify.unsupported", message: "This browser can't show notifications. Try Chrome, Edge, Firefox or Safari." })
                  : support === "install-first"
                    ? t({
                        id: "notify.install_first",
                        message: "On an iPhone or iPad, add this webmail to your Home Screen first (Share, then Add to Home Screen), then open it from there.",
                      })
                    : denied
                      ? t({
                          id: "notify.denied",
                          message: "Notifications are blocked for this site. Allow them in the browser's site settings, then come back here.",
                        })
                      : hereOn
                        ? t({ id: "notify.here_on", message: "Notifications are on." })
                        : t({ id: "notify.here_off", message: "Get told about new mail, even when the webmail is closed." })}
            </p>
          </div>
          {support === "ok" && !denied && checked && (
            <div className="flex items-center gap-2">
              {hereOn ? (
                <>
                  <ActionButton variant="outline" size="sm" action={sendTestNotification} args={[here]}>
                    <BellRing /> {t({ id: "notify.send_test", message: "Send a test" })}
                  </ActionButton>
                  <Button variant="ghost" size="sm" disabled={pending} onClick={turnOff}>
                    {t({ id: "notify.turn_off", message: "Turn off" })}
                  </Button>
                </>
              ) : (
                <Button variant="raised" disabled={pending} onClick={turnOn}>
                  <BellRing /> {t({ id: "notify.turn_on", message: "Turn on notifications" })}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium">{t({ id: "notify.your_devices", message: "Your devices" })}</p>
        {devices.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t({ id: "notify.no_devices", message: "No device yet. Turn notifications on from each phone or computer you use." })}</p>
        ) : (
          <ul className="divide-y divide-foreground/8 rounded-xl bg-foreground/4">
            {devices.map((d) => (
              <li key={d.id} className={cn("flex items-center gap-3 px-3 py-2.5 text-sm", !d.active && "text-muted-foreground")}>
                <DeviceIcon label={d.label} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {d.label || t({ id: "notify.device_browser", message: "Browser" })}
                    {d.id === here && <span className="ml-2 text-xs font-normal text-muted-foreground">{t({ id: "notify.this_one", message: "(this device)" })}</span>}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {d.lastError
                      ? t({ id: "notify.device_error", message: "The last notification couldn't be delivered." })
                      : d.lastSentAt
                        ? t({ id: "notify.device_last", message: `Last notified ${d.lastSentAt}` })
                        : t({ id: "notify.device_added", message: `Added ${d.createdAt}` })}
                  </span>
                </span>
                <ActionSwitch action={setDeviceActive} id={d.id} checked={d.active} label={t({ id: "notify.device_switch", message: "Notifications on this device" })} />
                <ActionButton
                  variant="ghost"
                  size="icon"
                  className="size-8 rounded-full text-muted-foreground"
                  action={removeDevice}
                  args={[d.id]}
                  aria-label={t({ id: "notify.remove_device", message: "Remove device" })}
                >
                  <Trash2 />
                </ActionButton>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** The browser's time zone, sent with the quiet hours so they follow the person's clock. */
export function TimeZoneInput({ saved }: { saved: string | null }) {
  const [zone, setZone] = useState(saved ?? "");
  useEffect(() => {
    try {
      setZone(Intl.DateTimeFormat().resolvedOptions().timeZone || saved || "");
    } catch {
      // Keep the saved one.
    }
  }, [saved]);
  return <input type="hidden" name="time_zone" value={zone} />;
}
