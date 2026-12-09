import { env } from "cloudflare:workers";
import { requestInfo } from "rwsdk/worker";
import { themeFrom } from "@/lib/theme";
import styles from "./styles.css?url";

export const Document: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  // The theme cookie is read here, so the first paint already has the right colours.
  <html lang={requestInfo.ctx.i18n?.locale ?? "en"} data-theme={requestInfo.ctx.theme ?? themeFrom(requestInfo.request.headers.get("Cookie"))}>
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
      <meta name="theme-color" content="#080b10" />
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
