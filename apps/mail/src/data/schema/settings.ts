import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** How this GentleMail is set up, and the state some workflows keep (0006). */
export const settings = sqliteTable("settings", {
  key: text().primaryKey(),
  value: text().notNull(),
});

/** Counters for rate limits, by what is counted and the window they count in (0017). */
export const rateCounts = sqliteTable(
  "rate_counts",
  {
    key: text().notNull(), // "subscribe:ip:<hash>", "subscribe:list:<id>"…
    window_start: integer().notNull(),
    count: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.window_start] })],
);
