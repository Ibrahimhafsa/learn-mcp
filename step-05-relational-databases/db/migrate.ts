// A small migration runner: applies the numbered SQL files in db/migrations/ in
// order, once each, and remembers which ones ran.
//
//   npm run db:migrate -- dev            apply anything new to the dev branch
//   npm run db:migrate -- dev --status   show what ran and what is waiting
//
// Why our own, and so short: the whole idea fits on one page (book lesson 19.6),
// it needs nothing beyond the `pg` driver the Worker already uses, and the SAME
// SQL files run on every branch, so every database ends up identical.
//
// Rules it enforces:
//  - Files are named NNNN_what_it_does.sql and run in number order.
//  - Each file runs inside one transaction: it fully applies or not at all.
//  - A file that already ran must not change. Its checksum is stored, and a
//    changed file stops the run. To fix a mistake, write a NEW migration.
//  - An advisory lock stops two runs from applying the same file at once.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { ownerTarget } from "./target.ts";

const FILE_NAME = /^\d{4}_[a-z0-9_]+\.sql$/;
const LOCK_ID = 727_274; // any number, as long as every run uses the same one

const target = ownerTarget(process.argv.slice(2));
const statusOnly = target.rest.includes("--status");
const dir = path.join(import.meta.dirname, "migrations");

const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
for (const f of files) if (!FILE_NAME.test(f)) throw new Error(`Bad migration file name: ${f}`);

const client = new pg.Client({ connectionString: target.url });
client.on("error", (e) => console.error("database connection error:", e.message));
await client.connect();

try {
  await client.query("SELECT pg_advisory_lock($1)", [LOCK_ID]);
  // The runner's own table: one row per applied file.
  await client.query(`
    CREATE TABLE IF NOT EXISTS public.schema_migrations (
      filename   text PRIMARY KEY,
      checksum   text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
  const done = new Map(
    (await client.query<{ filename: string; checksum: string }>("SELECT filename, checksum FROM public.schema_migrations"))
      .rows.map((r) => [r.filename, r.checksum]),
  );

  let applied = 0;
  for (const file of files) {
    const sql = await readFile(path.join(dir, file), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const before = done.get(file);
    if (before !== undefined) {
      if (before !== checksum) throw new Error(`${file} was changed after it ran. Write a new migration instead.`);
      console.log(`  already applied  ${file}`);
      continue;
    }
    if (statusOnly) {
      console.log(`  waiting          ${file}`);
      continue;
    }
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO public.schema_migrations (filename, checksum) VALUES ($1, $2)", [file, checksum]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw new Error(`${file} failed and was rolled back: ${(error as Error).message}`);
    }
    console.log(`  applied          ${file}`);
    applied++;
  }
  console.log(statusOnly ? `[${target.name}] status shown.` : `[${target.name}] done, ${applied} new migration(s).`);
} finally {
  await client.query("SELECT pg_advisory_unlock($1)", [LOCK_ID]).catch(() => {});
  await client.end();
}
