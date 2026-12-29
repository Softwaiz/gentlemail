// @ts-check
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import tailwindcss from "@tailwindcss/vite";

const repo = "https://github.com/Softwaiz/gentlemail";

export default defineConfig({
  site: "https://gentlemail.dev",
  // Served at gentlemail.dev/docs. Files are written to dist/docs so the paths match.
  base: "/docs",
  outDir: "./dist/docs",
  trailingSlash: "ignore",
  vite: { plugins: [tailwindcss()] },
  integrations: [
    starlight({
      title: "GentleMail docs",
      description: "Run GentleMail, the open-source multi-domain webmail, API and webhooks on your own Cloudflare account.",
      // The gentlemail.dev wordmark (lime dot on dark, olive on light) with a "docs" label (theme.css).
      logo: { dark: "./src/assets/wordmark.svg", light: "./src/assets/wordmark-ink.svg", alt: "GentleMail docs", replacesTitle: true },
      favicon: "/favicon.svg",
      // The social card for every docs page (source: social/og.html). Starlight sets the title and description.
      head: [
        { tag: "meta", attrs: { property: "og:image", content: "https://gentlemail.dev/docs/og.png" } },
        { tag: "meta", attrs: { property: "og:image:width", content: "1200" } },
        { tag: "meta", attrs: { property: "og:image:height", content: "630" } },
        { tag: "meta", attrs: { property: "og:image:alt", content: "GentleMail docs: deploy it, then send, read and catch mail in code." } },
        { tag: "meta", attrs: { name: "twitter:image", content: "https://gentlemail.dev/docs/og.png" } },
      ],
      // The header, phone menu and footer in the website's style, and light only (src/components).
      components: {
        Header: "./src/components/Header.astro",
        Footer: "./src/components/Footer.astro",
        MobileMenuToggle: "./src/components/MobileMenuToggle.astro",
        ThemeProvider: "./src/components/ThemeProvider.astro",
        ThemeSelect: "./src/components/ThemeSelect.astro",
      },
      // Code samples are small ink panels, like on the website: one dark theme, rounded, a soft shadow, no frame line.
      expressiveCode: {
        themes: ["github-dark-default"],
        styleOverrides: {
          borderRadius: "16px",
          borderColor: "transparent",
          codeBackground: "#05070b",
          frames: {
            editorBackground: "#05070b",
            terminalBackground: "#05070b",
            editorTabBarBackground: "#05070b",
            editorActiveTabBackground: "#05070b",
            editorActiveTabIndicatorTopColor: "#ebff01",
            editorTabBarBorderBottomColor: "transparent",
            terminalTitlebarBackground: "#05070b",
            terminalTitlebarBorderBottomColor: "transparent",
            frameBoxShadowCssValue: "0 14px 40px #080b101f",
          },
        },
      },
      social: [{ icon: "github", label: "GitHub", href: repo }],
      editLink: { baseUrl: `${repo}/edit/main/apps/docs/` },
      customCss: ["@fontsource-variable/google-sans", "./src/styles/global.css", "./src/styles/theme.css"],
      lastUpdated: true,
      sidebar: [
        { label: "Start here", items: ["index", "deploy", "updating"] },
        { label: "Using GentleMail", items: ["guides/drafts", "guides/contacts", "guides/notifications", "guides/signatures", "guides/lists", "guides/subscribe-pages", "guides/campaigns", "guides/sending", "guides/two-step", "guides/spam", "guides/languages", "mcp"] },
        {
          label: "API",
          items: ["api", "sdk", { label: "SDK changelog", link: "/sdk/changelog/" }, "api/keys", "api/send", "api/read", "api/contacts", "api/lists", "api/campaigns", "api/errors"],
        },
        { label: "Webhooks", items: ["webhooks", "webhooks/verify", "webhooks/recipes"] },
        { label: "Changelog", link: "/changelog/" },
      ],
    }),
  ],
});
