import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";

/*
 * The database through Drizzle (PRD 41): queries written against schema.ts, run on the same D1 binding. Only the
 * classes in src/data/ (and the workflows in src/lib/) use it, as with env.DB.
 */
export const db = drizzle(env.DB, { schema });
