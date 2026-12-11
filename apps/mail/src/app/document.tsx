import { env } from "cloudflare:workers";
import { requestInfo } from "rwsdk/worker";
import { FRAME, themeFrom } from "@/lib/theme";
import { zoneFrom } from "@/lib/timezone";
import styles from "./styles.css?url";

/** The theme cookie is read here, so the first paint already has the right colours. */
const currentTheme = () => requestInfo.ctx.theme ?? themeFrom(requestInfo.request.headers.get("Cookie"));

export const Document: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <html lang={requestInfo.ctx.i18n?.locale ?? "en"} data-theme={currentTheme()} data-tz={zoneFrom(requestInfo.request.headers.get("Cookie")) ?? undefined}>
    <head>
      <meta charSet="utf-8" />
      {/* Fields are 14px like the rest of the app. Safari on iPhone and iPad zooms into any field under 16px
          when it gets focus; maximum-scale=1 stops that, and Safari still lets people pinch to zoom. Other
          browsers would block pinch zoom with it (and don't zoom on focus), so only Apple devices get it. */}
      <meta
        name="viewport"
        content={
          /iPhone|iPad|iPod|Macintosh/.test(requestInfo.request.headers.get("User-Agent") ?? "")
            ? "width=device-width, initial-scale=1, maximum-scale=1"
            : "width=device-width, initial-scale=1"
        }
      />
      <meta name="theme-color" media="(prefers-color-scheme: light)" content={currentTheme() === "dark" ? FRAME.dark : FRAME.light} />
      <meta name="theme-color" media="(prefers-color-scheme: dark)" content={currentTheme() === "light" ? FRAME.light : FRAME.dark} />
      <meta name="robots" content="noindex, nofollow" />
      <title>{env.APP_NAME || "Mail"}</title>
      <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      <link rel="manifest" href="/manifest.webmanifest" />
      <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      <link rel="stylesheet" href={styles} />
      <link rel="modulepreload" href="/src/client.tsx" />
    </head>
    <body>
      {children}
      <script>import("/src/client.tsx")</script>
    </body>
  </html>
);
