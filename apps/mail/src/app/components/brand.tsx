import { env } from "cloudflare:workers";
import { cn } from "@/lib/utils";
import markSvg from "@/app/assets/mark.svg?raw";
import wordmarkSvg from "@/app/assets/wordmark.svg?raw";

export const appName = () => env.APP_NAME || "Mail";

/** The GentleMail logo is used only under that name; an instance renamed with APP_NAME shows its own name as text. */
export const hasLogo = () => appName() === "GentleMail";

// The wordmark's letters follow the text colour; its dot is lime, or the shade --wordmark-dot asks for (a light background).
const wordmarkHtml = wordmarkSvg
  .replaceAll('fill="#f5f5f0"', 'fill="currentColor"')
  .replaceAll('fill="#ebff01"', 'fill="var(--wordmark-dot, #ebff01)"')
  .replace("<svg ", '<svg aria-hidden="true" width="100%" height="100%" ');
const shadedHtml = wordmarkHtml
  .replaceAll('fill="currentColor"', 'fill="url(#wordmark-light)"')
  .replace(
    ">",
    `><defs><linearGradient id="wordmark-light" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="-81" y2="27"><stop offset="0" style="stop-color:light-dark(#59616a,#ffffff)"/><stop offset=".75" style="stop-color:light-dark(#080b10,#aeb6bf)"/></linearGradient></defs>`,
  );
const markHtml = markSvg.replace("<svg ", '<svg aria-hidden="true" width="100%" height="100%" ');

/** The "g." mark, also the favicon: ink tile, paper g, lime dot. Under another APP_NAME: its first letter. */
export function LogoMark({ className }: { className?: string }) {
  if (!hasLogo())
    return (
      <span
        aria-hidden="true"
        className={cn("grid size-7 shrink-0 place-items-center rounded-[22%] bg-[#080b10] font-bold text-[#f5f5f0]", className)}
      >
        <span>
          {appName().slice(0, 1).toLowerCase()}
          <span className="text-lime">.</span>
        </span>
      </span>
    );
  return <span className={cn("block size-7 shrink-0", className)} dangerouslySetInnerHTML={{ __html: markHtml }} />;
}

/** "gentlemail." as on gentlemail.dev, sized by its height. Under another APP_NAME: that name with a lime dot, as text. */
export function Wordmark({ className, shaded }: { className?: string; /** Large on the sign-in screen: lit from above, with a soft shadow, like the titles on gentlemail.dev. */ shaded?: boolean }) {
  if (!hasLogo())
    return (
      <span className={cn("leading-none font-bold tracking-[-0.04em]", className)}>
        {appName()}
        <span className="text-lime">.</span>
      </span>
    );
  return (
    <span role="img" aria-label={appName()} className={cn("block aspect-[547.37/108.7] h-[1.15em]", className)}>
      <span
        className={cn("block size-full [&>svg]:overflow-visible", shaded && "drop-shadow-[0_10px_12px_light-dark(#080b1026,#000000b3)]")}
        dangerouslySetInnerHTML={{ __html: shaded ? shadedHtml : wordmarkHtml }}
      />
    </span>
  );
}
