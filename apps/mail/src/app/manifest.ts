import { env } from "cloudflare:workers";

/**
 * The web app manifest, so the webmail can be installed on a phone or computer (and, on an iPhone,
 * receive notifications: Safari sends them only to apps added to the Home Screen). Served by the
 * Worker rather than as a file so it carries this instance's name.
 */
export function manifestHandler() {
  const name = env.APP_NAME || "GentleMail";
  const manifest = {
    name,
    short_name: name.length > 12 ? name.slice(0, 12) : name,
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#080b10",
    theme_color: "#080b10",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
  return new Response(JSON.stringify(manifest), {
    headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
