import { inArray, sql } from "drizzle-orm";
import type { DocumentStyle } from "@/lib/campaigns/document";
import { db, statement } from "../db";
import { settings } from "../schema";
import { CAMPAIGN_BRAND, CAMPAIGN_LANGUAGE, CAMPAIGN_PACE, CAMPAIGN_POSTAL, type CampaignSettings } from "./query";

/*
 * Writes to the settings table (see query.ts). D1 statements are returned where a workflow in src/lib/ saves a setting in
 * the same batch as other changes.
 *
 * Nothing here checks access: callers do, before calling. So never add "use server" to this file.
 */

/** Saves a setting, replacing its value. */
const upsert = (key: string, value: string) =>
  db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value: sql`excluded.value` } });

export class SettingMutation {
  /** Saves a setting, replacing its value (a statement, to run or to batch). */
  static put(key: string, value: string): D1PreparedStatement {
    return statement(upsert(key, value));
  }

  /** Saves a setting unless it's there already: when two requests make it at once, the first saved stays. */
  static async putIfMissing(key: string, value: string): Promise<void> {
    await db.insert(settings).values({ key, value }).onConflictDoNothing({ target: settings.key });
  }

  /** Deletes these settings (a statement, to run or to batch). */
  static remove(...keys: string[]): D1PreparedStatement {
    return statement(db.delete(settings).where(inArray(settings.key, keys)));
  }

  /** Keeps a design's look as the brand the next one starts with (a statement, saved with the design). */
  static campaignBrand(style: DocumentStyle): D1PreparedStatement {
    return SettingMutation.put(CAMPAIGN_BRAND, JSON.stringify(style));
  }

  static async setMfaRequired(on: boolean): Promise<void> {
    await upsert("require_mfa", on ? "1" : "0");
  }

  static async saveCampaignSettings(s: CampaignSettings): Promise<void> {
    await db.batch([upsert(CAMPAIGN_POSTAL, s.postalAddress), upsert(CAMPAIGN_PACE, JSON.stringify(s.pace)), upsert(CAMPAIGN_LANGUAGE, s.language)]);
  }
}
