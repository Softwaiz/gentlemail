import { CircleCheck, Link2Off, MailCheck, MailX, SearchX } from "lucide-react";
import { FormSelect } from "@/app/components/form-select";
import { TurnstileWidget } from "@/app/components/turnstile-widget";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { cn } from "@/lib/utils";
import { t } from "@lingui/core/macro";

/*
 * The public list pages: subscribe, thank you, confirm, unsubscribe. Shown to anyone, signed in or not, often on a
 * phone, so: one centred card, the app's fonts and colours, light or dark as the visitor's device is. They draw only
 * their props (pages/list-pages.tsx loads them; stories pass made-up data).
 */

export type LanguageOption = { value: string; label: string };

/** The frame every public page sits in. */
export function PublicCard({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-muted/40 px-4 py-10 sm:py-16">
      <div
        className={cn(
          "w-full rounded-xl border bg-card p-6 text-card-foreground shadow-[0_20px_60px_-30px_rgb(0_0_0/35%)] sm:p-8",
          "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-300",
          wide ? "max-w-lg" : "max-w-md",
        )}
      >
        {children}
      </div>
    </main>
  );
}

function Title({ children, sub }: { children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <header>
      <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em] text-balance">{children}</h1>
      {sub && <p className="mt-2 text-[15px] leading-relaxed text-pretty whitespace-pre-line text-muted-foreground">{sub}</p>}
    </header>
  );
}

function Label({ text, optional, children }: { text: string; optional?: boolean; children: React.ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      <span>
        {text}
        {optional && <span className="ml-1.5 font-normal text-muted-foreground">{t({ id: "list_page.optional", message: "optional" })}</span>}
      </span>
      {children}
    </label>
  );
}

/** A page that says one thing: confirmed, link expired, list not found… with an optional button. */
export function NoticeView({
  icon: Icon,
  tone = "neutral",
  title,
  body,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  tone?: "good" | "neutral" | "bad";
  title: string;
  body?: string;
  action?: { href: string; label: string };
}) {
  return (
    <PublicCard>
      <div className="text-center">
        <div
          className={cn(
            "mx-auto mb-5 grid size-12 place-items-center rounded-full",
            tone === "good" && "bg-lime/25 text-foreground dark:bg-lime/15 dark:text-lime",
            tone === "neutral" && "bg-muted text-muted-foreground",
            tone === "bad" && "bg-destructive/10 text-destructive",
          )}
        >
          <Icon className="size-6" />
        </div>
        <Title sub={body}>{title}</Title>
        {action && (
          <Button asChild className="mt-6">
            <a href={action.href}>{action.label}</a>
          </Button>
        )}
      </div>
    </PublicCard>
  );
}

/* ---------- Subscribe ---------- */

export type SubscribeValues = { email: string; firstName: string; lastName: string; language: string };

export type SubscribeViewProps = {
  list: { id: string; name: string; description: string };
  /** closed: the list asks for confirmation and can't send it yet. */
  state: "open" | "closed";
  values: SubscribeValues;
  error?: string | null;
  /** Turnstile's site key, when it's set up. */
  turnstile?: string | null;
  /** The form came from another site without Turnstile: one more step here. */
  verify?: boolean;
  languages: LanguageOption[];
};

export function SubscribeView({ list, state, values, error, turnstile, verify, languages }: SubscribeViewProps) {
  if (state === "closed")
    return (
      <NoticeView
        icon={MailX}
        title={list.name}
        body={t({ id: "list_page.closed", message: "This list isn't accepting subscriptions yet. Please come back later." })}
      />
    );
  return (
    <PublicCard>
      <Title sub={verify ? t({ id: "list_page.verify", message: "One more step: confirm you're a person, then subscribe." }) : list.description || undefined}>
        {list.name}
      </Title>
      {error && (
        <div role="alert" id="subscribe-error" className="mt-5 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
          {error}
        </div>
      )}
      <form method="post" action={`/l/${list.id}`} className="mt-6 grid gap-4">
        <Label text={t({ id: "list_page.email", message: "Email" })}>
          <Input
            name="email"
            type="email"
            required
            autoComplete="email"
            inputMode="email"
            defaultValue={values.email}
            autoFocus={!values.email}
            aria-invalid={!!error || undefined}
            aria-describedby={error ? "subscribe-error" : undefined}
            placeholder={t({ id: "list_page.email_placeholder", message: "you@example.com" })}
            className="h-10"
          />
        </Label>
        <div className="grid gap-4 sm:grid-cols-2">
          <Label text={t({ id: "list_page.first_name", message: "First name" })} optional>
            <Input name="first_name" autoComplete="given-name" maxLength={200} defaultValue={values.firstName} className="h-10" />
          </Label>
          <Label text={t({ id: "list_page.last_name", message: "Last name" })} optional>
            <Input name="last_name" autoComplete="family-name" maxLength={200} defaultValue={values.lastName} className="h-10" />
          </Label>
        </div>
        <Label text={t({ id: "list_page.language", message: "Emails in" })}>
          <FormSelect name="language" aria-label={t({ id: "list_page.language", message: "Emails in" })} defaultValue={values.language} options={languages} className="h-10" />
        </Label>
        {turnstile && <TurnstileWidget siteKey={turnstile} language={values.language} />}
        <Button type="submit" size="lg" className="mt-1 w-full motion-safe:active:scale-[0.99]">
          {t({ id: "list_page.subscribe", message: "Subscribe" })}
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          {t({ id: "list_page.leave_any_time", message: "You can leave at any time, from the link at the bottom of every email." })}
        </p>
      </form>
    </PublicCard>
  );
}

/** After subscribing. The same words whatever happened, so nobody learns whether an address was on the list. */
/** `canEmail`: the list can send confirmation emails (someone who left it comes back through one). */
export function ThanksView({ list, confirm, canEmail = true }: { list: { id: string; name: string }; confirm: boolean; canEmail?: boolean }) {
  return confirm ? (
    <NoticeView
      icon={MailCheck}
      tone="good"
      title={t({ id: "list_page.check_inbox", message: "Check your inbox" })}
      body={t({
        id: "list_page.check_inbox_body",
        message: `We sent you a link to confirm your subscription to ${list.name}. It works for 7 days. Nothing there? Look in your spam folder.`,
      })}
    />
  ) : (
    <NoticeView
      icon={CircleCheck}
      tone="good"
      title={t({ id: "list_page.thanks", message: "Thank you" })}
      body={
        canEmail
          ? t({
              id: "list_page.thanks_body",
              message: `You're subscribed to ${list.name}. If this address had left the list before, check your inbox: coming back needs a click to confirm.`,
            })
          : t({
              id: "list_page.thanks_body_no_email",
              message: `You're subscribed to ${list.name}. If this address had left the list before, it can't come back from this page yet: ask whoever runs the list.`,
            })
      }
    />
  );
}

/* ---------- Confirm ---------- */

export function ConfirmView({ state, list }: { state: "ask" | "confirmed" | "already" | "expired"; list: { id: string; name: string } }) {
  // Opening the link changes nothing (mail scanners open every link): the button confirms, posting to this address.
  if (state === "ask")
    return (
      <PublicCard>
        <div className="text-center">
          <div className="mx-auto mb-5 grid size-12 place-items-center rounded-full bg-lime/25 text-foreground dark:bg-lime/15 dark:text-lime">
            <MailCheck className="size-6" />
          </div>
          <Title sub={t({ id: "list_page.confirm_ask_body", message: `Press the button to start receiving ${list.name}. If you didn't ask for it, close this page: nothing happens.` })}>
            {t({ id: "list_page.confirm_ask", message: "Confirm your subscription" })}
          </Title>
          <form method="post" className="mt-6">
            <Button type="submit">{t({ id: "list_page.confirm_button", message: "Confirm my subscription" })}</Button>
          </form>
        </div>
      </PublicCard>
    );
  if (state === "expired")
    return (
      <NoticeView
        icon={Link2Off}
        title={t({ id: "list_page.expired", message: "This link has expired" })}
        body={t({ id: "list_page.expired_body", message: `Confirmation links work for 7 days. Subscribe to ${list.name} again to get a new one.` })}
        action={{ href: `/l/${list.id}`, label: t({ id: "list_page.subscribe_again", message: "Subscribe again" }) }}
      />
    );
  return (
    <NoticeView
      icon={CircleCheck}
      tone="good"
      title={
        state === "confirmed"
          ? t({ id: "list_page.confirmed", message: "You're subscribed" })
          : t({ id: "list_page.already", message: "You're already subscribed" })
      }
      body={t({ id: "list_page.confirmed_body", message: `Welcome to ${list.name}. You can leave at any time, from the link at the bottom of every email.` })}
    />
  );
}

export const InvalidLinkView = () => (
  <NoticeView
    icon={Link2Off}
    tone="bad"
    title={t({ id: "list_page.invalid", message: "This link doesn't work" })}
    body={t({ id: "list_page.invalid_body", message: "It may have been cut short when it was copied. Open it again from the email." })}
  />
);

export const ListNotFoundView = () => (
  <NoticeView
    icon={SearchX}
    title={t({ id: "list_page.not_found", message: "This list doesn't exist" })}
    body={t({ id: "list_page.not_found_body", message: "It may have been closed. Check the address you followed." })}
  />
);

export const TooManyView = () => (
  <NoticeView
    icon={MailX}
    tone="bad"
    title={t({ id: "list_page.too_many", message: "Too many tries" })}
    body={t({ id: "list_page.too_many_body", message: "Please wait an hour, then try again." })}
  />
);

/* ---------- Unsubscribe ---------- */

export type UnsubscribeViewProps = {
  token: string;
  list: { id: string; name: string };
  email: string;
  /** Whether they're still on this list (pending or subscribed). */
  active: boolean;
  /** Other lists from the same sender they're on. */
  others: { id: string; name: string }[];
  /** They just left: this list, or every list from its sender (by name). The page then says so. */
  left?: { all: boolean; names: string[] } | null;
  language: string;
  languages: LanguageOption[];
  languageSaved?: boolean;
};

export function UnsubscribeView({ token, list, email, active, others, left, language, languages, languageSaved }: UnsubscribeViewProps) {
  const action = `/u/${token}`;
  const languageForm = (
    <form method="post" action={action} className="mt-6 border-t pt-5">
      <input type="hidden" name="intent" value="language" />
      <div className="flex items-end gap-2">
        <label className="grid flex-1 gap-1.5 text-sm font-medium">
          {t({ id: "list_page.language", message: "Emails in" })}
          <FormSelect name="language" aria-label={t({ id: "list_page.language", message: "Emails in" })} defaultValue={language} options={languages} />
        </label>
        <Button type="submit" variant="outline">
          {t({ id: "list_page.save", message: "Save" })}
        </Button>
      </div>
      {languageSaved && (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          {t({ id: "list_page.language_saved", message: "Saved. Emails you still get come in this language." })}
        </p>
      )}
    </form>
  );

  if (left) {
    return (
      <PublicCard>
        <div className="mb-5 grid size-12 place-items-center rounded-full bg-muted text-muted-foreground">
          <CircleCheck className="size-6" />
        </div>
        <Title
          sub={t({ id: "list_page.left_body", message: "It takes effect now: you won't get their emails any more. You didn't need to do anything else." })}
        >
          {left.all
            ? t({ id: "list_page.left_all", message: "You've left every list from this sender" })
            : t({ id: "list_page.left_one", message: `You've left ${list.name}` })}
        </Title>
        {left.all && left.names.length > 0 && (
          <ul className="mt-4 list-disc pl-5 text-sm text-muted-foreground">
            {left.names.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
        <p className="mt-6 text-sm text-muted-foreground">
          {t({ id: "list_page.changed_mind", message: "Changed your mind?" })}{" "}
          <a href={`/l/${list.id}`} className="font-medium text-foreground underline underline-offset-4 hover:no-underline focus-visible:outline-2 focus-visible:outline-violet">
            {t({ id: "list_page.subscribe_again", message: "Subscribe again" })}
          </a>
        </p>
      </PublicCard>
    );
  }

  return (
    <PublicCard>
      <Title
        sub={
          active
            ? t({ id: "list_page.leave_body", message: `${email} will stop getting ${list.name}. No email is sent to confirm.` })
            : t({ id: "list_page.not_on_body", message: `${email} isn't on ${list.name}: it already left, or never confirmed.` })
        }
      >
        {active ? t({ id: "list_page.leave_title", message: `Leave ${list.name}?` }) : t({ id: "list_page.not_on", message: `You're not on ${list.name}` })}
      </Title>
      <div className="mt-6 grid gap-3">
        {active && (
          <form method="post" action={action}>
            <input type="hidden" name="scope" value="list" />
            <Button type="submit" variant="destructive" size="lg" className="w-full motion-safe:active:scale-[0.99]">
              {t({ id: "list_page.leave_list", message: `Leave ${list.name}` })}
            </Button>
          </form>
        )}
        {others.length > 0 && (
          <form method="post" action={action}>
            <input type="hidden" name="scope" value="sender" />
            <Button
              type="submit"
              variant="outline"
              size="lg"
              className="w-full text-destructive hover:bg-destructive/10 hover:text-destructive motion-safe:active:scale-[0.99]"
            >
              {t({ id: "list_page.leave_sender", message: "Leave every list from this sender" })}
            </Button>
            <p className="mt-2 text-xs text-muted-foreground">
              {t({ id: "list_page.leave_sender_hint", message: `Also: ${others.map((o) => o.name).join(", ")}.` })}
            </p>
          </form>
        )}
      </div>
      {languageForm}
    </PublicCard>
  );
}
