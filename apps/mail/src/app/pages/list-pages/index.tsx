import type { RequestInfo } from "rwsdk/worker";
import { field, redirect } from "@/app/http";
import { LOCALES, LOCALE_NAMES, type Locale, createI18n, isLocale } from "@/lib/i18n";
import { readLink } from "@/lib/lists/links";
import { confirmSubscription, leave, leavePage, pageIpAllowed, sendingProblem, setLanguage, subscribeFromPage } from "@/lib/lists/pages";
import { ListQuery } from "@/data/lists/query";
import { allowTurnstile, turnstileSiteKey, verifyTurnstile } from "@/lib/turnstile";
import { publicUrl } from "@/lib/webhooks";
import { t } from "@lingui/core/macro";
import {
  ConfirmView,
  InvalidLinkView,
  ListNotFoundView,
  type SubscribeValues,
  SubscribeView,
  ThanksView,
  TooManyView,
  UnsubscribeView,
} from "./views";

/*
 * The public list pages (PRD 16). Plain routes, not server functions: nobody is signed in. They act only through the
 * list id in the address or a signed link, never read a session, and accept forms posted from other sites (the embed
 * form, mail apps' one-click unsubscribe), so checkOrigin lets their POSTs through (http.ts).
 */

const languages = () => LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }));

/** Light or dark as the visitor's device is, unless they chose a theme in the app on this browser. */
function publicPage(ri: RequestInfo, locale?: Locale) {
  if (!/(?:^|;\s*)theme=/.test(ri.request.headers.get("Cookie") ?? "")) ri.ctx.theme = "system";
  if (locale) ri.ctx.i18n = createI18n(locale);
  // Each answer is for this visitor only (a thank-you, a confirmation): never kept by a cache.
  ri.response.headers.set("Cache-Control", "no-store");
}

const ipOf = (request: Request) => request.headers.get("CF-Connecting-IP") ?? "unknown";
const baseOf = (request: Request) => publicUrl() || new URL(request.url).origin;

/* ---------- /l/<list>: subscribe ---------- */

function subscribeForm(ri: RequestInfo, list: { id: string; name: string; description: string }, values: SubscribeValues, extra: { error?: string; verify?: boolean } = {}) {
  const siteKey = turnstileSiteKey();
  if (siteKey) allowTurnstile(ri.response.headers);
  return <SubscribeView list={list} state="open" values={values} turnstile={siteKey} languages={languages()} {...extra} />;
}

export async function SubscribePage(ri: RequestInfo) {
  publicPage(ri);
  const list = await ListQuery.get(ri.params.id);
  if (!list) {
    ri.response.status = 404;
    return <ListNotFoundView />;
  }
  if (list.confirm && (await sendingProblem(list))) return <SubscribeView list={list} state="closed" values={blank(ri)} languages={languages()} />;
  return subscribeForm(ri, list, blank(ri));
}

const blank = (ri: RequestInfo): SubscribeValues => ({ email: "", firstName: "", lastName: "", language: ri.ctx.i18n.locale });

/** The page's form, or one embedded on another site: the same fields, posted here. */
export async function subscribePost(ri: RequestInfo) {
  publicPage(ri);
  const { request, response } = ri;
  const list = await ListQuery.get(ri.params.id);
  if (!list) {
    response.status = 404;
    return <ListNotFoundView />;
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    form = new FormData();
  }
  const language = field(form, "language");
  const values: SubscribeValues = {
    email: field(form, "email").slice(0, 254),
    firstName: field(form, "first_name").slice(0, 200),
    lastName: field(form, "last_name").slice(0, 200),
    language: isLocale(language) ? language : ri.ctx.i18n.locale,
  };

  // Every post from an IP address counts, before Turnstile is asked: failed checks are limited too.
  if (!(await pageIpAllowed(ipOf(request)))) {
    response.status = 429;
    return <TooManyView />;
  }
  if (turnstileSiteKey()) {
    const token = field(form, "cf-turnstile-response");
    // From another site, without the widget: the same form here, filled in, with the widget.
    if (!token) return subscribeForm(ri, list, values, { verify: true });
    if (!(await verifyTurnstile(token, request.headers.get("CF-Connecting-IP")))) {
      response.status = 400;
      return subscribeForm(ri, list, values, { error: t({ id: "list_page.turnstile_failed", message: "We couldn't check you're a person. Please try again." }) });
    }
  }

  const outcome = await subscribeFromPage(list, { email: values.email, firstName: values.firstName, lastName: values.lastName, language: values.language }, { base: baseOf(request) });
  switch (outcome) {
    case "rate_limited":
      response.status = 429;
      return <TooManyView />;
    case "closed":
      return <SubscribeView list={list} state="closed" values={values} languages={languages()} />;
    case "invalid_email":
      response.status = 400;
      return subscribeForm(ri, list, values, { error: t({ id: "list_page.invalid_email", message: "Enter a valid email address." }) });
    default:
      return redirect(`/l/${list.id}/thanks`);
  }
}

export async function ThanksPage(ri: RequestInfo) {
  publicPage(ri);
  const list = await ListQuery.get(ri.params.id);
  if (!list) {
    ri.response.status = 404;
    return <ListNotFoundView />;
  }
  return <ThanksView list={list} confirm={!!list.confirm} canEmail={!(await sendingProblem(list))} />;
}

/* ---------- /l/confirm/<token> ---------- */

/** GET shows the Confirm button (changing nothing); its POST confirms. The link's id is the request's. */
export const ConfirmPage = (ri: RequestInfo) => confirmView(ri, false);
export const confirmPost = (ri: RequestInfo) => confirmView(ri, true);

async function confirmView(ri: RequestInfo, confirm: boolean) {
  const claim = await readLink(ri.params.token, "confirm");
  const outcome = claim && (await confirmSubscription(claim.subscriberId, claim.listId, confirm));
  if (!outcome) {
    publicPage(ri);
    ri.response.status = 404;
    return <InvalidLinkView />;
  }
  publicPage(ri, isLocale(outcome.language) ? outcome.language : undefined);
  return <ConfirmView state={outcome.state} list={outcome.list} />;
}

/* ---------- /u/<token>: unsubscribe ---------- */

async function unsubscribeView(ri: RequestInfo, extra: { left?: { all: boolean; names: string[] }; languageSaved?: boolean } = {}) {
  const claim = await readLink(ri.params.token, "unsubscribe");
  const page = claim && (await leavePage(claim.subscriberId, claim.listId));
  if (!page) {
    publicPage(ri);
    ri.response.status = 404;
    return <InvalidLinkView />;
  }
  const locale = (isLocale(page.language) ? page.language : ri.ctx.i18n.locale) as Locale;
  publicPage(ri, locale);
  return (
    <UnsubscribeView
      token={ri.params.token}
      list={page.list}
      email={page.email}
      active={page.status === "pending" || page.status === "subscribed"}
      others={page.others}
      language={locale}
      languages={languages()}
      {...extra}
    />
  );
}

export const UnsubscribePage = (ri: RequestInfo) => unsubscribeView(ri);

/**
 * The page's buttons, and one-click unsubscribe (RFC 8058): a mail app posts `List-Unsubscribe=One-Click` to the
 * List-Unsubscribe address and gets 200, no page, no cookies needed.
 */
export async function unsubscribePost(ri: RequestInfo) {
  const claim = await readLink(ri.params.token, "unsubscribe");
  let form: FormData;
  try {
    form = await ri.request.formData();
  } catch {
    form = new FormData();
  }
  if (form.get("List-Unsubscribe") === "One-Click") {
    if (!claim) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    await leave(claim.subscriberId, claim.listId, "list", "header");
    return new Response("Unsubscribed", { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  if (!claim) return unsubscribeView(ri);

  if (field(form, "intent") === "language") {
    const language = field(form, "language");
    await setLanguage(claim.subscriberId, isLocale(language) ? language : null);
    return unsubscribeView(ri, { languageSaved: true });
  }
  const all = field(form, "scope") === "sender";
  const before = await leavePage(claim.subscriberId, claim.listId);
  if (!before) return unsubscribeView(ri);
  await leave(claim.subscriberId, claim.listId, all ? "sender" : "list", "link");
  return unsubscribeView(ri, { left: { all, names: [before.list.name, ...(all ? before.others.map((o) => o.name) : [])] } });
}
