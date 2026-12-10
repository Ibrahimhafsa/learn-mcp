// Loads the sample sales into one company, as the owner role.
//
//   npm run db:seed -- dev --org <orgId>            load (safe to repeat)
//   npm run db:seed -- dev --org <orgId> --reset    delete that company's sales data first
//
// <orgId> is the company's ID from the sign-in database (member.organizationId).
import pg from "pg";
import { seedCompany, resetCompany } from "./seed-lib.ts";
import { ownerTarget } from "./target.ts";

const target = ownerTarget(process.argv.slice(2));
const at = target.rest.indexOf("--org");
const orgId = at >= 0 ? target.rest[at + 1] : undefined;
if (!orgId) throw new Error("Give the company with --org <orgId>.");

const client = new pg.Client({ connectionString: target.url });
client.on("error", (e) => console.error("database connection error:", e.message));
await client.connect();
try {
  if (target.rest.includes("--reset")) {
    await resetCompany(client, orgId);
    console.log(`[${target.name}] cleared the sales data of ${orgId}`);
  }
  const counts = await seedCompany(client, orgId, (line) => console.log("  " + line));
  console.log(`[${target.name}] ${orgId} now has:`, counts);
} finally {
  await client.end();
}
