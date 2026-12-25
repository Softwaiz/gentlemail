import { env } from "cloudflare:workers";
import type { DocumentStyle } from "@/lib/campaigns/document";
import { CAMPAIGN_BRAND, CAMPAIGN_LANGUAGE, CAMPAIGN_PACE, CAMPAIGN_POSTAL, type CampaignSettings } from "./query";

/*
 * Writes to the settings table (see query.ts). Statements are returned where a workflow saves a setting in the same batch
 * as other changes.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file.
 */

export class SettingMutation {
  /** Saves a setting, replacing its value (a statement, to run or to batch). */
  static put(key: string, value: string): D1PreparedStatement {
    return env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, value);
  }

  /** Saves a setting unless it's there already: when two requests make it at once, the first saved stays. */
  static async putIfMissing(key: string, value: string): Promise<void> {
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING").bind(key, value).run();
  }

  /** Deletes these settings (a statement, to run or to batch). */
  static remove(...keys: string[]): D1PreparedStatement {
    return env.DB.prepare(`DELETE FROM settings WHERE key IN (${keys.map(() => "?").join(",")})`).bind(...keys);
  }

  /** Keeps a design's look as the brand the next one starts with (a statement, saved with the design). */
  static campaignBrand(style: DocumentStyle): D1PreparedStatement {
    return SettingMutation.put(CAMPAIGN_BRAND, JSON.stringify(style));
  }

  static async setMfaRequired(on: boolean): Promise<void> {
    await SettingMutation.put("require_mfa", on ? "1" : "0").run();
  }

  static async saveCampaignSettings(s: CampaignSettings): Promise<void> {
    await env.DB.batch([
      SettingMutation.put(CAMPAIGN_POSTAL, s.postalAddress),
      SettingMutation.put(CAMPAIGN_PACE, JSON.stringify(s.pace)),
      SettingMutation.put(CAMPAIGN_LANGUAGE, s.language),
    ]);
  }
}
