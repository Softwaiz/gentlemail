import { msg } from "@lingui/core/macro";
import type { Footer } from "./render";
import { createI18n, isLocale } from "../i18n";

/*
 * The footer of every campaign email (PRD 16, decision 8), in the subscriber's language from the app's catalogs
 * (English when they have none we know): why they get it, who sends it and from where, and how to stop.
 */

const reason = (list: string) => msg({ id: "campaign_mail.reason", message: `You're receiving this because you subscribed to ${list}.` });
const UNSUBSCRIBE = msg({ id: "campaign_mail.unsubscribe", message: "Unsubscribe" });
const VIEW_ONLINE = msg({ id: "campaign_mail.view_online", message: "View it in your browser" });

export function campaignFooter(language: string | null | undefined, info: { listName: string; senderName: string; postalAddress: string; unsubscribeUrl: string }): Footer {
  const i18n = createI18n(isLocale(language) ? language : "en");
  return {
    reason: i18n._(reason(info.listName)),
    sender: info.senderName,
    address: info.postalAddress.trim(),
    unsubscribeLabel: i18n._(UNSUBSCRIBE),
    unsubscribeUrl: info.unsubscribeUrl,
    viewLabel: i18n._(VIEW_ONLINE),
  };
}
