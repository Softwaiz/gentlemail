"use client";

import { Bell, KeyRound, Languages, LogOut, Monitor, Moon, Shield, Sun } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/app/components/ui/dropdown-menu";
import { Initials } from "@/app/components/ui/initials";
import { MenuButton } from "@/app/components/ui/menu-button";
import { initials } from "@/lib/util";
import { FRAME, THEME_COOKIE, THEMES, type Theme } from "@/lib/theme";
import { LOCALE_NAMES, LOCALES, type Locale, i18n } from "@/lib/i18n";
import { setLanguageAction } from "@/app/actions/language";
import { signOutNow } from "@/app/components/push";
import { msg, t } from "@lingui/core/macro";

const themeLabel = {
  dark: { label: msg({ id: "menu.theme_dark", message: "Dark" }), Icon: Moon },
  light: { label: msg({ id: "menu.theme_light", message: "Light" }), Icon: Sun },
  system: { label: msg({ id: "menu.theme_system", message: "Same as device" }), Icon: Monitor },
} as const;

/**
 * Saved on the account (every device follows it); the server sets this device's cookie once it is.
 * Then the page reloads in it. If it couldn't be saved, nothing changes and an error says so.
 */
async function applyLanguage(language: Locale | null) {
  try {
    const r = await setLanguageAction(language);
    if (r?.ok) return location.reload();
    toast.error(r?.error ?? t({ id: "common.failed_connection", message: "That didn't work. Check your connection and try again." }));
  } catch {
    toast.error(t({ id: "common.failed_connection", message: "That didn't work. Check your connection and try again." }));
  }
}

/** Applies at once and is remembered for a year in this browser; the server reads it on the next page load. */
function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  // The phone's status bar takes the frame's colour.
  const dark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) m.content = dark ? FRAME.dark : FRAME.light;
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${THEME_COOKIE}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

export function UserMenu({ name, email, isAdmin, language }: { name: string; email: string; isAdmin: boolean; language: string | null }) {
  const [theme, setTheme] = useState<Theme>(() =>
    typeof document === "undefined" ? "dark" : ((document.documentElement.dataset.theme as Theme) ?? "dark"),
  );
  const logout = signOutNow;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <MenuButton className="w-full">
        <Initials letters={initials(name)} tone="me" className="size-8" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm leading-5 font-semibold text-sidebar-foreground">{name}</span>
          <span className="block truncate text-xs text-sidebar-muted">{email}</span>
        </span>
        </MenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={8} collisionPadding={12} className="w-(--radix-dropdown-menu-trigger-width) min-w-58">
        {isAdmin && (
          <DropdownMenuItem asChild>
            <a href="/admin">
              <Shield /> {t({ id: "menu.admin", message: "Admin" })}
            </a>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild>
          <a href="/account/security">
            <KeyRound /> {t({ id: "menu.security", message: "Security" })}
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href="/account/notifications">
            <Bell /> {t({ id: "menu.notifications", message: "Notifications" })}
          </a>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{t({ id: "menu.theme", message: "Theme" })}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={(v) => {
            setTheme(v as Theme);
            applyTheme(v as Theme);
          }}
        >
          {THEMES.map((t) => {
            const { label, Icon } = themeLabel[t];
            return (
              <DropdownMenuRadioItem key={t} value={t} onSelect={(e) => e.preventDefault()}>
                <Icon /> {i18n._(label)}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          {t({ id: "menu.language", message: "Language" })}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup value={language ?? "browser"} onValueChange={(v) => applyLanguage(v === "browser" ? null : (v as Locale))}>
          {LOCALES.map((l) => (
            <DropdownMenuRadioItem key={l} value={l} lang={l} onSelect={(e) => e.preventDefault()}>
              <Languages /> {LOCALE_NAMES[l]}
            </DropdownMenuRadioItem>
          ))}
          <DropdownMenuRadioItem value="browser" onSelect={(e) => e.preventDefault()}>
            <Monitor /> {t({ id: "menu.language_browser", message: "Same as browser" })}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={logout}>
          <LogOut /> {t({ id: "menu.logout", message: "Log out" })}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
