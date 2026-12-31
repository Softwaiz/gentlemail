import { defineConfig } from "drizzle-kit";

/*
 * drizzle-kit writes new migrations from the schema (PRD 41): change src/data/schema/, run `npx drizzle-kit generate --name
 * what_changes`, read the SQL it wrote before committing it (see README, Database). It starts from migrations/meta/, a
 * snapshot of the tables as the hand-written migrations up to 0029 leave them, so the next file is 0030_… with only the
 * change. Wrangler applies the .sql files and ignores meta/.
 */
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/data/schema/index.ts",
  out: "./migrations",
});
