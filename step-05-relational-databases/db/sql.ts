// Runs SQL you type, as the owner role, and prints the rows. For looking around
// and for demonstrations. Never used by the Worker.
//
//   npm run db:sql -- dev "select count(*) from staging.flat_sales"
//   npm run db:sql -- dev --rollback "update ...; select ..."   (undone afterwards)
import pg from "pg";
import { ownerTarget } from "./target.ts";

const target = ownerTarget(process.argv.slice(2));
const rollback = target.rest.includes("--rollback");
const sql = target.rest.filter((a) => a !== "--rollback").join(" ");
if (!sql) throw new Error("Give the SQL to run as the last argument.");

const client = new pg.Client({ connectionString: target.url });
client.on("error", (e) => console.error("database connection error:", e.message));
await client.connect();
try {
  if (rollback) await client.query("BEGIN");
  const result = await client.query(sql); // several statements come back as a list
  for (const r of Array.isArray(result) ? result : [result]) {
    console.log(`-- ${r.command}${r.rows.length ? `, ${r.rows.length} row(s)` : r.rowCount != null ? `, ${r.rowCount} row(s) affected` : ""}`);
    if (r.rows.length) console.table(r.rows);
  }
} catch (error) {
  console.log(`ERROR: ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  if (rollback) await client.query("ROLLBACK").catch(() => {});
  await client.end();
}
