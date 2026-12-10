import type { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import {
  ANOMALY_SQL,
  COMPARABLE,
  paramsFor,
  QUESTION_NAMES,
  QUESTIONS,
  type QuestionName,
} from "./questions";
import { COLUMNS_SQL, CONSTRAINTS_SQL, ROW_COUNTS_SQL, TABLE_NAMES, TABLES } from "./schema";
import type { Caller } from "./tenant";

// Tool names, descriptions and schemas are prompts: the model reads them to
// decide when to call a tool and what to pass, so they say what and when, and
// what each tool does NOT do.
//
// These tools only READ. They run fixed SQL that is written in this project; the
// model picks a question by name and passes a year and a limit as values, and can
// never send SQL. The company always comes from the verified token (`caller`), so
// no tool has a company or user input at all.

const SCOPE = "sales:read";

function errorResult(text: string) {
  // isError tells the model the call failed; the text says how to recover.
  return { isError: true as const, content: [{ type: "text" as const, text }] };
}

// The same checks every tool starts with: signed in, and allowed to read sales data.
function check(caller: Caller | undefined) {
  if (!caller) throw new Error("This request is not signed in.");
  if (!caller.principal.scopes.includes(SCOPE)) {
    return errorResult(
      `403 Forbidden: this connection was not given the '${SCOPE}' permission. Disconnect and connect again, and allow it.`,
    );
  }
  return undefined;
}

// A database problem is logged for us, and the model gets a calm, useful message
// (never the raw error, which could mention table or host names).
async function guarded(run: () => Promise<ReturnType<typeof okResult>>) {
  try {
    return await run();
  } catch (error) {
    console.error("sales tool failed:", (error as Error).message);
    return errorResult(
      "The sales database did not answer. Try the same call again in a moment; if it keeps failing, tell a company admin.",
    );
  }
}

function okResult(text: string, structuredContent: Record<string, unknown>) {
  return { content: [{ type: "text" as const, text }], structuredContent };
}

const cell = z.union([z.string(), z.number(), z.null()]);
const row = z.record(z.string(), cell);

const year = z
  .number()
  .int()
  .min(2000)
  .max(2100)
  .optional()
  .describe("Only count orders placed in this calendar year, such as 2025. Omit to include every year.");
const limit = z
  .number()
  .int()
  .min(1)
  .max(50)
  .default(10)
  .describe("For ranked questions, how many rows to return, 1 to 50. Defaults to 10.");

const describeInput = z
  .object({
    design: z
      .enum(["all", "normalized", "staging"])
      .default("all")
      .describe(
        "'normalized' for the five final tables (3NF), 'staging' for the original spreadsheet and the 1NF and 2NF steps, 'all' for everything. Defaults to 'all'.",
      ),
  })
  .strict();

const describeOutput = z.object({
  tables: z.array(
    z.object({
      table: z.string(),
      stage: z.string().describe("raw spreadsheet, 1NF, 2NF or 3NF"),
      yourRows: z.number().describe("How many rows YOUR company has in this table."),
      columns: z.array(z.object({ name: z.string(), type: z.string(), nullable: z.boolean() })),
      primaryKey: z.string().nullable(),
      foreignKeys: z.array(z.string()),
      unique: z.array(z.string()),
      checks: z.array(z.string()),
    }),
  ),
});

const answerInput = z
  .object({
    question: z.enum(QUESTION_NAMES).describe("Which named question to answer. See the tool description for the list."),
    year,
    limit,
  })
  .strict();

const answerOutput = z.object({
  question: z.string(),
  title: z.string(),
  year: z.number().nullable(),
  rows: z.array(row),
});

const compareInput = z
  .object({
    question: z.enum(COMPARABLE).describe("The question to ask of both designs."),
    year,
    limit,
  })
  .strict();

const compareOutput = z.object({
  question: z.string(),
  year: z.number().nullable(),
  flat: z.array(row).describe("The answer from the flat spreadsheet table."),
  normalized: z.array(row).describe("The answer from the normalized (3NF) tables."),
  totals: z.object({
    flat: z.number().describe("Revenue the flat table could add up."),
    normalized: z.number().describe("Revenue the normalized tables add up."),
    missingFromFlat: z.number(),
  }),
  differences: z.array(
    z.object({ key: z.string(), flat: z.number().nullable(), normalized: z.number().nullable(), difference: z.number() }),
  ),
  anomalies: z.object({
    rowsWithSeveralProductsInOneCell: z.number(),
    exampleOrders: z.array(z.object({ order_ref: z.string(), product_name: z.string() })),
    customersWithMoreThanOneCity: z.array(z.object({ email: z.string(), cities: z.array(z.string()), rows: z.number() })),
    spreadsheetRows: z.number(),
    customers: z.number(),
  }),
  explanations: z.array(z.string()),
});

const membersOutput = z.object({
  members: z.array(z.object({ userId: z.string(), name: z.string(), email: z.string(), role: z.enum(["admin", "member"]) })),
});

const money = (n: number) => `Rs ${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

export function registerTools(server: McpServer, caller: Caller | undefined): void {
  server.registerTool(
    "describe_schema",
    {
      title: "Describe the sales database",
      description:
        "Shows how the company's sales database is designed: each table, its columns and types, its primary key, foreign keys, unique and check rules, and how many rows YOUR company has in it. Use it when the user asks what data is available, how the tables relate, or why the design looks the way it does (the original spreadsheet, then first, second and third normal form). Call it before answer_business_question if you are unsure what a question can cover. It describes structure only: it does not return sales figures.",
      inputSchema: describeInput,
      outputSchema: describeOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ design }) => {
      const denied = check(caller);
      if (denied) return denied;
      const { principal, db } = caller!;
      return guarded(async () => {
        const wanted = TABLES.filter((t) =>
          design === "all" ? true : design === "normalized" ? t.stage === "3NF" : t.stage !== "3NF",
        ).map((t) => t.name);
        const [columns, constraints, counts] = await Promise.all([
          db.query<{ table: string; name: string; type: string; nullable: boolean }>(COLUMNS_SQL, [TABLE_NAMES]),
          db.query<{ table: string; kind: string; definition: string }>(CONSTRAINTS_SQL, [TABLE_NAMES]),
          db.query<{ table: string; rows: number }>(ROW_COUNTS_SQL, [principal.orgId]),
        ]);
        const tables = TABLES.filter((t) => wanted.includes(t.name)).map((t) => {
          const mine = constraints.filter((c) => c.table === t.name);
          return {
            table: t.name,
            stage: t.stage,
            yourRows: counts.find((c) => c.table === t.name)?.rows ?? 0,
            columns: columns.filter((c) => c.table === t.name).map(({ name, type, nullable }) => ({ name, type, nullable })),
            primaryKey: mine.find((c) => c.kind === "p")?.definition ?? null,
            foreignKeys: mine.filter((c) => c.kind === "f").map((c) => c.definition),
            unique: mine.filter((c) => c.kind === "u").map((c) => c.definition),
            checks: mine.filter((c) => c.kind === "c").map((c) => c.definition),
          };
        });
        const text =
          `${tables.length} table(s). Every table starts its keys with org_id, so each row belongs to one company.\n` +
          tables
            .map((t) => `- ${t.table} [${t.stage}], ${t.columns.length} columns, ${t.yourRows} of your rows. ${t.primaryKey ?? ""}`)
            .join("\n");
        return okResult(text, { tables });
      });
    },
  );

  server.registerTool(
    "answer_business_question",
    {
      title: "Answer a business question",
      description:
        "Answers one of ten named sales questions for the user's company from the normalized sales tables. Choose the question by name: monthly_revenue (revenue and orders per month), top_products (best sellers by revenue), best_customers (customers who spent most), revenue_by_category, revenue_by_city, average_order_value (per month), orders_per_customer (most frequent buyers), new_customers_by_month (first orders), slowest_products (fewest units sold, including products that never sold), repeat_customers (who came back). Use it for any question about sales, revenue, customers or products that one of these covers. 'year' narrows to a calendar year; 'limit' applies to the ranked questions. It cannot answer other questions, and it never runs SQL you write: if none of the ten fits, say so rather than guessing.",
      inputSchema: answerInput,
      outputSchema: answerOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ question, year, limit }) => {
      const denied = check(caller);
      if (denied) return denied;
      const { principal, db } = caller!;
      const q = QUESTIONS[question as QuestionName];
      return guarded(async () => {
        const rows = await db.query<Record<string, string | number | null>>(q.sql, paramsFor(q, principal.orgId, year, limit));
        const text =
          rows.length === 0
            ? `${q.title}: no data for this company${year ? ` in ${year}` : ""}. If this is a new company, its sales data may not be loaded yet.`
            : `${q.title}${year ? ` (${year})` : ""}: ${rows.length} row(s).\n` +
              rows.map((r) => Object.entries(r).map(([k, v]) => `${k}=${v}`).join(", ")).join("\n");
        return okResult(text, { question, title: q.title, year: year ?? null, rows });
      });
    },
  );

  server.registerTool(
    "compare_designs",
    {
      title: "Compare the flat spreadsheet with the normalized design",
      description:
        "Asks the SAME question of the original flat spreadsheet table and of the normalized tables, and reports where the answers differ and why: rows that hold several products in one cell (which SQL cannot add up), a customer recorded with two cities, and how many times the same customer facts are repeated. Use it when the user asks why the old spreadsheet gave wrong or inconsistent numbers, why normalization matters, or to show the difference between the two designs. Works for monthly_revenue, top_products, best_customers, revenue_by_category and revenue_by_city. For an ordinary business answer use answer_business_question instead: this tool is for explaining the design.",
      inputSchema: compareInput,
      outputSchema: compareOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ question, year, limit }) => {
      const denied = check(caller);
      if (denied) return denied;
      const { principal, db } = caller!;
      const q = QUESTIONS[question as QuestionName];
      const spec = "compare" in q ? q.compare : undefined;
      if (!spec) return errorResult(`'${question}' has no flat-table version. Choose one of: ${COMPARABLE.join(", ")}.`);
      return guarded(async () => {
        const org = principal.orgId;
        const yr = year ?? null;
        // Up to 200 groups from each side, so the comparison covers more than the top few.
        const wide = paramsFor(q, org, year, 200);
        const [normalizedAll, flatAll, flatTotals, normalizedTotal, squeezed, cities, repetition] = await Promise.all([
          db.query<Record<string, string | number>>(q.sql, wide),
          db.query<Record<string, string | number>>(spec.flatSql, wide),
          db.query<{ clean_revenue: number | null; squeezed_rows: number }>(ANOMALY_SQL.flatTotals, [org, yr]),
          db.query<{ revenue: number }>(ANOMALY_SQL.normalizedTotal, [org, yr]),
          db.query<{ order_ref: string; product_name: string }>(ANOMALY_SQL.squeezedRows, [org]),
          db.query<{ email: string; cities: string[]; rows: number }>(ANOMALY_SQL.customersWithManyCities, [org]),
          db.query<{ flat_rows: number; customers: number; products: number }>(ANOMALY_SQL.repetition, [org]),
        ]);

        // Line the two answers up by name and keep the groups where they disagree.
        const flatBy = new Map(flatAll.map((r) => [String(r[spec.key]), Number(r[spec.value])]));
        const normBy = new Map(normalizedAll.map((r) => [String(r[spec.key]), Number(r[spec.value])]));
        const differences = [...new Set([...flatBy.keys(), ...normBy.keys()])]
          .map((key) => {
            const f = flatBy.get(key) ?? null;
            const n = normBy.get(key) ?? null;
            return { key, flat: f, normalized: n, difference: Math.round(((n ?? 0) - (f ?? 0)) * 100) / 100 };
          })
          .filter((d) => d.difference !== 0)
          .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference) || a.key.localeCompare(b.key))
          .slice(0, 15);

        const flatTotal = flatTotals[0]?.clean_revenue ?? 0;
        const normTotal = normalizedTotal[0]?.revenue ?? 0;
        const squeezedCount = flatTotals[0]?.squeezed_rows ?? 0;
        const rep = repetition[0] ?? { flat_rows: 0, customers: 0, products: 0 };
        const missing = Math.round((normTotal - flatTotal) * 100) / 100;

        const explanations: string[] = [];
        if (squeezedCount > 0) {
          explanations.push(
            `${squeezedCount} spreadsheet row(s) put several products in one cell (like 'a; b'). That breaks first normal form: SQL cannot add up a cell of text, so the flat answer leaves them out and is ${money(missing)} short. The normalized tables hold one row per product line, so nothing is lost.`,
          );
        }
        if (cities.length > 0) {
          explanations.push(
            `${cities.length} customer(s) appear with more than one city (for example ${cities[0]!.email}: ${cities[0]!.cities.join(" and ")}). The spreadsheet repeats the city on every row and old rows were never updated, so city-based answers split one customer in two. In the normalized design the city is stored once.`,
          );
        }
        if (rep.customers > 0) {
          explanations.push(
            `The spreadsheet stores customer details on ${rep.flat_rows} rows for only ${rep.customers} customers, and product details just as often for ${rep.products} products. Every repeat is a chance for the copies to disagree.`,
          );
        }

        const structured = {
          question,
          year: yr,
          flat: flatAll.slice(0, limit),
          normalized: normalizedAll.slice(0, limit),
          totals: { flat: flatTotal, normalized: normTotal, missingFromFlat: missing },
          differences,
          anomalies: {
            rowsWithSeveralProductsInOneCell: squeezedCount,
            exampleOrders: squeezed,
            customersWithMoreThanOneCity: cities,
            spreadsheetRows: rep.flat_rows,
            customers: rep.customers,
          },
          explanations,
        };
        const text =
          `${q.title}: flat design ${money(flatTotal)} vs normalized ${money(normTotal)} (missing from flat: ${money(missing)}).\n` +
          (differences.length ? `Biggest differences:\n${differences.slice(0, 5).map((d) => `- ${d.key}: flat ${d.flat ?? "none"}, normalized ${d.normalized ?? "none"}`).join("\n")}\n` : "The two designs agree for this question.\n") +
          explanations.map((e) => `* ${e}`).join("\n");
        return okResult(text, structured);
      });
    },
  );

  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description:
        "Lists everyone in the caller's company with their role (admin or member). Only company admins may use it; a member gets a 403 Forbidden error. It always lists the company the user connected with, and cannot look at another company.",
      inputSchema: z.object({}),
      outputSchema: membersOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const denied = check(caller);
      if (denied) return denied;
      const { principal } = caller!;
      // The role was looked up in the member table for this very request.
      if (principal.role !== "admin") {
        return errorResult("403 Forbidden: only company admins can list members. Ask an admin of your company.");
      }
      const rows = await env.AUTH_DB.prepare(
        "SELECT u.id AS userId, u.name, u.email, m.role FROM member m JOIN user u ON u.id = m.userId WHERE m.organizationId = ? ORDER BY m.createdAt LIMIT 200",
      )
        .bind(principal.orgId)
        .all<{ userId: string; name: string; email: string; role: string }>();
      const members = rows.results.map((r) => ({
        ...r,
        role: r.role.split(",").includes("admin") ? ("admin" as const) : ("member" as const),
      }));
      return okResult(
        `${members.length} member(s):\n` + members.map((m) => `- ${m.name} <${m.email}> (${m.role})`).join("\n"),
        { members },
      );
    },
  );
}
