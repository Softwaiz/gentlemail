import { cn } from "@/lib/utils";

/**
 * A tab with nothing in it yet: a picture, what's missing, and how to get it. Pictures are drawn in the muted text
 * colour with one lime accent; their dashed link drifts (CSS `dash-drift`, only when motion is allowed).
 */
export function EmptyState({
  art,
  title,
  hint,
  page,
  className,
}: {
  art: React.ReactNode;
  title: string;
  hint: React.ReactNode;
  /** It's all there is on the page (an empty folder): centred in it, with a bigger title. */
  page?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center px-4 py-12 text-center", page && "flex-1 justify-center pb-[12vh]", className)}>
      {art}
      <p className={cn("mt-5 font-medium", page && "mt-7 text-xl font-bold tracking-[-0.02em]")}>{title}</p>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{hint}</p>
    </div>
  );
}

const art = "h-20 w-auto text-muted-foreground sm:h-24";
const drift = "stroke-current motion-safe:animate-[dash-drift_1.6s_linear_infinite]";

/** Connected assistants: an assistant's chat bubble, not linked yet to the mail server. */
export function NoAssistantArt() {
  return (
    <svg viewBox="0 0 160 72" className={art} fill="none" aria-hidden="true">
      {/* The assistant: a chat bubble with a spark. */}
      <path d="M8 14a8 8 0 0 1 8-8h28a8 8 0 0 1 8 8v20a8 8 0 0 1-8 8H26l-9 8v-8h-1a8 8 0 0 1-8-8z" className="fill-card stroke-current" strokeWidth="1.5" />
      <path d="M30 15l2.2 5.3L37.5 22.5l-5.3 2.2L30 30l-2.2-5.3-5.3-2.2 5.3-2.2z" className="fill-unread" />
      {/* The link that isn't made yet. */}
      <path d="M58 26h44" className={drift} strokeWidth="1.5" strokeDasharray="4 5" strokeLinecap="round" />
      <circle cx="80" cy="26" r="7" className="fill-background stroke-current" strokeWidth="1.5" />
      <path d="M77.5 23.5l5 5m0-5l-5 5" className="stroke-current" strokeWidth="1.5" strokeLinecap="round" />
      {/* The mail server: a box with an envelope. */}
      <rect x="108" y="6" width="44" height="40" rx="8" className="fill-card stroke-current" strokeWidth="1.5" />
      <rect x="117" y="16" width="26" height="18" rx="2.5" className="stroke-current" strokeWidth="1.5" />
      <path d="M117.5 17.5l12.5 9 12.5-9" className="stroke-current" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M116 56h36M124 64h20" className="stroke-current opacity-40" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Webhooks: mail arrives, but no URL is waiting for the event yet. */
export function NoWebhookArt() {
  return (
    <svg viewBox="0 0 160 72" className={art} fill="none" aria-hidden="true">
      {/* Mail arriving, with a lime dot: new. */}
      <rect x="8" y="10" width="44" height="32" rx="5" className="fill-card stroke-current" strokeWidth="1.5" />
      <path d="M9 12l21 15 21-15" className="stroke-current" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx="51" cy="10" r="5" className="fill-unread" />
      {/* The event on its way, with nowhere to land. */}
      <path d="M60 26h40" className={drift} strokeWidth="1.5" strokeDasharray="4 5" strokeLinecap="round" />
      <path d="M97 21l6 5-6 5" className="stroke-current" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      {/* Your endpoint: a window with a { } in it, dashed because it isn't there yet. */}
      <rect x="110" y="6" width="42" height="40" rx="7" className="stroke-current" strokeWidth="1.5" strokeDasharray="4 4" />
      <path d="M110 16h42" className="stroke-current opacity-40" strokeWidth="1.5" />
      <path d="M125 22c-3 0-3 2-3 4.5s0 2.5-2.5 3c2.5.5 2.5.5 2.5 3s0 4.5 3 4.5M137 22c3 0 3 2 3 4.5s0 2.5 2.5 3c-2.5.5-2.5.5-2.5 3s0 4.5-3 4.5" className="stroke-current" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M118 56h34M126 64h18" className="stroke-current opacity-40" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** API keys: a key, and the program that will use it, not there yet. */
export function NoKeyArt() {
  return (
    <svg viewBox="0 0 160 72" className={art} fill="none" aria-hidden="true">
      {/* The key: a round head with a lime eye, and its teeth. */}
      <circle cx="24" cy="26" r="14" className="fill-card stroke-current" strokeWidth="1.5" />
      <circle cx="24" cy="26" r="5" className="fill-unread" />
      <path d="M38 26h18v8M48 26v6" className="stroke-current" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      {/* On its way to a program. */}
      <path d="M64 26h36" className={drift} strokeWidth="1.5" strokeDasharray="4 5" strokeLinecap="round" />
      <path d="M97 21l6 5-6 5" className="stroke-current" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      {/* The program: a terminal window with a prompt, dashed because it has no key yet. */}
      <rect x="110" y="6" width="42" height="40" rx="7" className="stroke-current" strokeWidth="1.5" strokeDasharray="4 4" />
      <path d="M110 16h42" className="stroke-current opacity-40" strokeWidth="1.5" />
      <path d="M119 25l5 4.5-5 4.5M128 35h10" className="stroke-current" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M118 56h34M126 64h18" className="stroke-current opacity-40" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Domains: a domain on the web, not yet a zone this app sends from. */
export function NoDomainArt() {
  return (
    <svg viewBox="0 0 160 72" className={art} fill="none" aria-hidden="true">
      {/* The domain: a globe, with a lime point on it. */}
      <circle cx="28" cy="26" r="18" className="fill-card stroke-current" strokeWidth="1.5" />
      <path d="M10 26h36M28 8c-6 5-8 11-8 18s2 13 8 18M28 8c6 5 8 11 8 18s-2 13-8 18" className="stroke-current" strokeWidth="1.5" />
      <circle cx="40" cy="13" r="4.5" className="fill-unread" />
      {/* On its way to Cloudflare. */}
      <path d="M58 26h40" className={drift} strokeWidth="1.5" strokeDasharray="4 5" strokeLinecap="round" />
      <path d="M95 21l6 5-6 5" className="stroke-current" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      {/* The zone: a cloud, dashed because it isn't connected yet. */}
      <path d="M118 40h25a9 9 0 0 0 1-18 13 13 0 0 0-25-4 11 11 0 0 0-1 22z" className="stroke-current" strokeWidth="1.5" strokeDasharray="4 4" strokeLinejoin="round" />
      <path d="M116 56h36M124 64h20" className="stroke-current opacity-40" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Mailboxes: an address, with no inbox to land in yet. */
export function NoMailboxArt() {
  return (
    <svg viewBox="0 0 160 72" className={art} fill="none" aria-hidden="true">
      {/* The address: a tag with a lime eyelet. */}
      <path d="M8 16a6 6 0 0 1 6-6h28l12 16-12 16H14a6 6 0 0 1-6-6z" className="fill-card stroke-current" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx="42" cy="26" r="4" className="fill-unread" />
      <path d="M17 22h16M17 30h10" className="stroke-current opacity-60" strokeWidth="1.5" strokeLinecap="round" />
      {/* On its way to an inbox. */}
      <path d="M62 26h36" className={drift} strokeWidth="1.5" strokeDasharray="4 5" strokeLinecap="round" />
      <path d="M95 21l6 5-6 5" className="stroke-current" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      {/* The inbox: a tray, dashed because it doesn't exist yet. */}
      <rect x="110" y="6" width="42" height="40" rx="7" className="stroke-current" strokeWidth="1.5" strokeDasharray="4 4" />
      <path d="M110 30h11l3 6h14l3-6h11" className="stroke-current" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M118 56h34M126 64h18" className="stroke-current opacity-40" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Senders: a From address, waiting for its domain's DNS records to be verified. */
export function NoSenderArt() {
  return (
    <svg viewBox="0 0 160 72" className={art} fill="none" aria-hidden="true">
      {/* The campaign: an envelope with a lime "From" line. */}
      <rect x="8" y="10" width="44" height="32" rx="5" className="fill-card stroke-current" strokeWidth="1.5" />
      <path d="M9 12l21 15 21-15" className="stroke-current" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M14 37h14" className="stroke-unread" strokeWidth="2.5" strokeLinecap="round" />
      {/* On its way to be checked. */}
      <path d="M60 26h40" className={drift} strokeWidth="1.5" strokeDasharray="4 5" strokeLinecap="round" />
      <path d="M97 21l6 5-6 5" className="stroke-current" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      {/* The domain's DNS: three records, dashed because they aren't there yet. */}
      <rect x="110" y="6" width="42" height="40" rx="7" className="stroke-current" strokeWidth="1.5" strokeDasharray="4 4" />
      <path d="M118 17h26M118 26h20M118 35h24" className="stroke-current opacity-60" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M118 56h34M126 64h18" className="stroke-current opacity-40" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** The do-not-send list: mail on its way, and a barrier nothing has hit yet. */
export function NoBlockedArt() {
  return (
    <svg viewBox="0 0 160 72" className={art} fill="none" aria-hidden="true">
      {/* Mail going out. */}
      <rect x="8" y="10" width="44" height="32" rx="5" className="fill-card stroke-current" strokeWidth="1.5" />
      <path d="M9 12l21 15 21-15" className="stroke-current" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M60 26h40" className={drift} strokeWidth="1.5" strokeDasharray="4 5" strokeLinecap="round" />
      {/* The stop: a round sign with a lime bar, standing in the road, with nobody stopped yet. */}
      <circle cx="128" cy="26" r="18" className="fill-card stroke-current" strokeWidth="1.5" />
      <path d="M119 26h18" className="stroke-unread" strokeWidth="3" strokeLinecap="round" />
      <path d="M118 56h20M110 64h36" className="stroke-current opacity-40" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Campaigns: one email, written once, on its way to the people on a list, who aren't reached yet. */
export function NoCampaignArt() {
  return (
    <svg viewBox="0 0 160 72" className={art} fill="none" aria-hidden="true">
      {/* The campaign: a page of writing, with a lime button. */}
      <rect x="8" y="6" width="40" height="44" rx="6" className="fill-card stroke-current" strokeWidth="1.5" />
      <path d="M16 16h24M16 23h18M16 30h22" className="stroke-current opacity-60" strokeWidth="1.5" strokeLinecap="round" />
      <rect x="16" y="36" width="16" height="7" rx="2" className="fill-unread" />
      {/* On its way, a few at a time. */}
      <path d="M56 26h40" className={drift} strokeWidth="1.5" strokeDasharray="4 5" strokeLinecap="round" />
      <path d="M93 21l6 5-6 5" className="stroke-current" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      {/* The people on the list, dashed because nobody has it yet. */}
      <circle cx="116" cy="16" r="6" className="stroke-current" strokeWidth="1.5" strokeDasharray="3 3" />
      <path d="M106 36a10 10 0 0 1 20 0" className="stroke-current" strokeWidth="1.5" strokeDasharray="3 3" strokeLinecap="round" />
      <circle cx="140" cy="16" r="6" className="stroke-current" strokeWidth="1.5" strokeDasharray="3 3" />
      <path d="M130 36a10 10 0 0 1 20 0" className="stroke-current" strokeWidth="1.5" strokeDasharray="3 3" strokeLinecap="round" />
      <path d="M110 56h40M118 64h24" className="stroke-current opacity-40" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
