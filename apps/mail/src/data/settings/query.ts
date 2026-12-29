import { env } from "cloudflare:workers";
import { type PaceSettings, readPaceSettings } from "@/lib/campaigns/pace";
import { type Locale, isLocale } from "@/lib/i18n";
import { DEFAULT_STYLE, type DocumentStyle, parseDocument } from "@/lib/campaigns/document";

/*
 * The settings table: how this GentleMail is set up (two-step for everyone, campaign defaults), and the state some
 * workflows keep there (SES, update checks, sweeps, notification keys). Every read of it goes through here; each workflow
 * still decides what its own keys mean. Writes are in mutation.ts.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file.
 */

/** In SQL: an admin requires two-step verification from everyone. The one place this rule is written. */
export const MFA_REQUIRED_SQL = "EXISTS (SELECT 1 FROM settings WHERE key = 'require_mfa' AND value = '1')";

export const CAMPAIGN_POSTAL = "campaign_postal_address";
export const CAMPAIGN_PACE = "campaign_pace";
export const CAMPAIGN_LANGUAGE = "campaign_language";
/** The look of the last design saved (PRD 36, "brand"): the whole email's colours, font and width, offered to the next. */
export const CAMPAIGN_BRAND = "campaign_brand";

export type CampaignSettings = { postalAddress: string; pace: PaceSettings; language: Locale };

export class SettingQuery {
  /** One setting's value, or null when it was never saved. */
  static async get(key: string): Promise<string | null> {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
    return row?.value ?? null;
  }

  /** Several settings at once (a few keys, not a list that grows): the ones saved, by key. */
  static async getMany(...keys: string[]): Promise<Map<string, string>> {
    const { results } = await env.DB.prepare(`SELECT key, value FROM settings WHERE key IN (${keys.map(() => "?").join(",")})`)
      .bind(...keys)
      .all<{ key: string; value: string }>();
    return new Map(results.map((r) => [r.key, r.value]));
  }

  /** Whether an admin requires two-step verification from everyone. */
  /** The brand a new design starts with: the last one saved, or GentleMail's plain look. */
  static async campaignBrand(): Promise<DocumentStyle> {
    const raw = await SettingQuery.get(CAMPAIGN_BRAND);
    if (!raw) return { ...DEFAULT_STYLE };
    let props: unknown = null;
    try {
      props = JSON.parse(raw);
    } catch {
      return { ...DEFAULT_STYLE };
    }
    const r = parseDocument({ root: { props }, content: [] });
    return r.ok ? r.value.root.props : { ...DEFAULT_STYLE };
  }

  static async isMfaRequired(): Promise<boolean> {
    return !!(await env.DB.prepare(`SELECT ${MFA_REQUIRED_SQL} AS required`).first<{ required: number }>())?.required;
  }

  /** Campaign defaults (Campaigns → Settings): the postal address in the footer, the pace and the language. */
  static async campaignSettings(): Promise<CampaignSettings> {
    const saved = await SettingQuery.getMany(CAMPAIGN_POSTAL, CAMPAIGN_PACE, CAMPAIGN_LANGUAGE);
    const language = saved.get(CAMPAIGN_LANGUAGE) ?? null;
    return { postalAddress: saved.get(CAMPAIGN_POSTAL) ?? "", pace: readPaceSettings(saved.get(CAMPAIGN_PACE) ?? null), language: isLocale(language) ? language : "en" };
  }
}
