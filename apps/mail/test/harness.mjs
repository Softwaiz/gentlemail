/*
 * Runs the built Worker (dist/, from `vite build`) in Miniflare (workerd, the Workers runtime) with an
 * in-memory D1 database and R2 bucket, the migrations applied. Shared by the tests in this folder.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Miniflare } from "miniflare";

export const APP = new URL("..", import.meta.url).pathname;
export const BASE = "http://gentlemail.test";

export const sha256 = (s) => createHash("sha256").update(s).digest("hex");

/** A SQL literal, for seed statements. */
export const q = (v) => (v === null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);

/** The migrations, one statement at a time (they hold no triggers, so ";" at a line end ends a statement). */
function migrationStatements(app) {
  const dir = join(app, "migrations");
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .flatMap((f) =>
      readFileSync(join(dir, f), "utf8")
        .replace(/--.*$/gm, "")
        .split(/;\s*$/m)
        .map((st) => st.trim())
        .filter(Boolean),
    );
}

/**
 * Starts the Worker with the migrations and `seed` (SQL statements, one per line ending in ";") applied.
 * `app` is the built apps/mail folder to run (this one by default), `bindings` adds to its settings,
 * `outbound(request)` answers what it fetches from the internet, and `serviceBindings` adds fakes the Worker
 * calls by binding (TEST_SEND: the fake Send for confirmation emails). `onLog(line)` gets what the Worker logs. `served`: a local port; the built pages' scripts
 * and styles are served too, and the Worker listens on 127.0.0.1 at that port, for a real browser to open.
 */
export async function startWorker(seed, { app = APP, bindings = {}, outbound, serviceBindings, served, onLog } = {}) {
  const config = JSON.parse(readFileSync(join(app, "dist/worker/wrangler.json"), "utf8"));
  const mf = new Miniflare({
    scriptPath: join(app, "dist/worker", config.main),
    modules: true,
    modulesRules: [{ type: "ESModule", include: ["**/*.js", "**/*.mjs"] }],
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    bindings: { ...config.vars, PUBLIC_URL: BASE, ...bindings },
    d1Databases: { DB: "test" },
    r2Buckets: { MAIL_BUCKET: "test" },
    ...(outbound && { outboundService: outbound }),
    ...(serviceBindings && { serviceBindings }),
    ...(onLog && { handleStructuredLogs: ({ message }) => void onLog(message) }),
    ...(served && { assets: { directory: join(app, "dist/client"), binding: config.assets?.binding ?? "ASSETS", routerConfig: { has_user_worker: true } }, host: "127.0.0.1", port: served }),
    // Lets tests deliver mail to the Worker's email handler (POST /cdn-cgi/local/email).
    unsafeTriggerHandlers: true,
    email: { send_email: [{ name: "EMAIL" }] },
    durableObjects: Object.fromEntries((config.durable_objects?.bindings ?? []).map((b) => [b.name, b.class_name])),
    ratelimits: Object.fromEntries((config.ratelimits ?? []).map((r) => [r.name, { namespace_id: r.namespace_id, simple: r.simple }])),
  });
  const db = await mf.getD1Database("DB");
  await db.batch([...migrationStatements(app), ...seed.split(/;\n/)].filter((st) => st.trim()).map((st) => db.prepare(st)));
  return { mf, db, request: (path, init) => mf.dispatchFetch(BASE + path, { redirect: "manual", ...init }) };
}
