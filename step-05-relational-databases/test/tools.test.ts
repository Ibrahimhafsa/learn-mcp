import { env } from "cloudflare:workers";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectedFromSample, generateSampleSales } from "../db/sample-sales";
import { resetCompany, seedCompany } from "../db/seed-lib";
import { QUESTION_NAMES } from "../src/questions";
import { callTool } from "./call-tool";
import { rpc } from "./rpc";
import { companyOf, getToken, signUp } from "./session";

// The three sales tools against REAL Postgres. Company A is loaded with the sample
// spreadsheet; company B signs in too but has no data. Every figure is checked
// against an independent sum in JavaScript, and B must never see A's rows.
const urls = env as unknown as { TEST_OWNER_URL: string };
const expected = expectedFromSample(generateSampleSales());
const LONG = 120_000;

let tokenA = "", tokenB = "", orgA = "", orgB = "";

async function asOwner<T>(run: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: urls.TEST_OWNER_URL });
  client.on("error", () => {});
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  const a = await signUp("sales-a@example.com");
  const b = await signUp("sales-b@example.com");
  orgA = await companyOf(a.userId);
  orgB = await companyOf(b.userId);
  tokenA = await getToken(a);
  tokenB = await getToken(b);
  await asOwner((c) => seedCompany(c, orgA));
}, LONG);

afterAll(async () => {
  await asOwner(async (c) => {
    await resetCompany(c, orgA);
    await resetCompany(c, orgB);
  });
}, LONG);

const sum = (rows: { revenue: number }[]) => Math.round(rows.reduce((t, r) => t + r.revenue, 0) * 100) / 100;

describe("tool metadata", () => {
  it("every sales tool is marked read-only and has no company or SQL input", async () => {
    const r = await rpc("tools/list", {}, 1, undefined, tokenA);
    const tools = r.body.result.tools as { name: string; annotations: Record<string, boolean>; inputSchema: { properties: object } }[];
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["answer_business_question", "compare_designs", "describe_schema", "list_company_members"],
    );
    for (const t of tools) {
      expect(t.annotations.readOnlyHint, t.name).toBe(true);
      expect(t.annotations.destructiveHint, t.name).toBe(false);
      const inputs = Object.keys(t.inputSchema.properties ?? {});
      for (const forbidden of ["sql", "query", "org_id", "orgId", "company", "userId", "table"]) {
        expect(inputs, t.name).not.toContain(forbidden);
      }
    }
  });

  it("the notes tools, resources and prompts are gone", async () => {
    const tools = (await rpc("tools/list", {}, 1, undefined, tokenA)).body.result.tools as { name: string }[];
    expect(tools.some((t) => t.name.includes("note"))).toBe(false);
    expect((await callTool("list_notes", {}, 2, tokenA)).body.error).toBeDefined();
  });
});

describe("describe_schema", () => {
  it("lists the tables, keys and the caller's own row counts", async () => {
    const r = await callTool("describe_schema", {}, 1, tokenA);
    expect(r.body.result.isError, JSON.stringify(r.body)).not.toBe(true);
    const tables = r.body.result.structuredContent.tables as {
      table: string; yourRows: number; primaryKey: string | null; foreignKeys: string[]; columns: { name: string }[];
    }[];
    expect(tables).toHaveLength(10);
    const items = tables.find((t) => t.table === "public.order_items")!;
    expect(items.primaryKey).toContain("org_id");
    expect(items.foreignKeys.length).toBe(2);
    expect(items.yourRows).toBe(expected.lines);
    expect(tables.find((t) => t.table === "staging.flat_sales")!.yourRows).toBe(expected.flatRows);
    expect(tables.find((t) => t.table === "public.customers")!.columns.map((c) => c.name)).toContain("city");
  }, LONG);

  it("can show only the normalized tables", async () => {
    const r = await callTool("describe_schema", { design: "normalized" }, 1, tokenA);
    expect((r.body.result.structuredContent.tables as unknown[]).length).toBe(5);
  }, LONG);

  it("never reports another company's row counts", async () => {
    const r = await callTool("describe_schema", {}, 1, tokenB);
    const tables = r.body.result.structuredContent.tables as { yourRows: number }[];
    expect(tables.every((t) => t.yourRows === 0)).toBe(true);
  }, LONG);

  it("rejects extra inputs such as a table name", async () => {
    const r = await callTool("describe_schema", { table: "pg_authid" }, 1, tokenA);
    expect(r.body.error ?? r.body.result?.isError).toBeTruthy();
  });
});

describe("answer_business_question", () => {
  it("monthly_revenue adds up to the independent total", async () => {
    const r = await callTool("answer_business_question", { question: "monthly_revenue" }, 1, tokenA);
    const rows = r.body.result.structuredContent.rows as { month: string; orders: number; revenue: number }[];
    expect(sum(rows)).toBe(expected.revenue);
    expect(rows.reduce((t, x) => t + x.orders, 0)).toBe(expected.orders);
    expect([...rows].map((x) => x.month)).toEqual(rows.map((x) => x.month).sort());
  }, LONG);

  it("every one of the ten questions runs and returns rows for company A", async () => {
    expect(QUESTION_NAMES).toHaveLength(10);
    for (const question of QUESTION_NAMES) {
      const r = await callTool("answer_business_question", { question }, 1, tokenA);
      expect(r.body.result.isError, `${question}: ${JSON.stringify(r.body)}`).not.toBe(true);
      expect((r.body.result.structuredContent.rows as unknown[]).length, question).toBeGreaterThan(0);
    }
  }, LONG);

  it("limit bounds ranked answers and year narrows them", async () => {
    const top = await callTool("answer_business_question", { question: "top_products", limit: 3 }, 1, tokenA);
    const rows = top.body.result.structuredContent.rows as { revenue: number }[];
    expect(rows).toHaveLength(3);
    expect(rows[0]!.revenue).toBeGreaterThanOrEqual(rows[1]!.revenue);
    const none = await callTool("answer_business_question", { question: "monthly_revenue", year: 2001 }, 2, tokenA);
    expect(none.body.result.structuredContent.rows).toEqual([]);
  }, LONG);

  it("refuses a question that is not on the list, a limit that is too big, and SQL", async () => {
    for (const args of [
      { question: "DROP TABLE orders" },
      { question: "top_products", limit: 5000 },
      { question: "top_products", sql: "select * from pg_authid" },
    ]) {
      const r = await callTool("answer_business_question", args, 1, tokenA);
      expect(r.body.error ?? r.body.result?.isError, JSON.stringify(args)).toBeTruthy();
    }
  });

  it("repeat_customers counts the 24 customers", async () => {
    const r = await callTool("answer_business_question", { question: "repeat_customers" }, 1, tokenA);
    expect(r.body.result.structuredContent.rows[0].customers).toBe(expected.customers);
  }, LONG);
});

describe("compare_designs", () => {
  it("shows the flat design missing revenue and a customer with two cities", async () => {
    const r = await callTool("compare_designs", { question: "monthly_revenue" }, 1, tokenA);
    expect(r.body.result.isError, JSON.stringify(r.body)).not.toBe(true);
    const s = r.body.result.structuredContent;
    expect(s.totals.normalized).toBe(expected.revenue);
    expect(s.totals.flat).toBeLessThan(s.totals.normalized);
    expect(s.totals.missingFromFlat).toBeGreaterThan(0);
    expect(s.anomalies.rowsWithSeveralProductsInOneCell).toBe(expected.multiProductRows);
    expect(s.anomalies.customersWithMoreThanOneCity.length).toBeGreaterThan(0);
    expect(s.differences.length).toBeGreaterThan(0);
    expect(s.explanations.join(" ")).toContain("first normal form");
  }, LONG);

  it("works for every comparable question", async () => {
    for (const question of ["top_products", "best_customers", "revenue_by_category", "revenue_by_city"]) {
      const r = await callTool("compare_designs", { question }, 1, tokenA);
      expect(r.body.result.isError, `${question}: ${JSON.stringify(r.body)}`).not.toBe(true);
    }
  }, LONG);

  it("refuses a question that has no flat version", async () => {
    const r = await callTool("compare_designs", { question: "repeat_customers" }, 1, tokenA);
    expect(r.body.error ?? r.body.result?.isError).toBeTruthy();
  });
});

describe("one company never sees another's rows", () => {
  it("company B gets empty answers from every question while A has data", async () => {
    for (const question of QUESTION_NAMES) {
      const r = await callTool("answer_business_question", { question }, 1, tokenB);
      expect(r.body.result.isError, question).not.toBe(true);
      const rows = r.body.result.structuredContent.rows as Record<string, number | string>[];
      // repeat_customers always returns one summary row, of zeros
      if (question === "repeat_customers") expect(rows[0]!.customers).toBe(0);
      else expect(rows, question).toEqual([]);
      expect(JSON.stringify(r.body)).not.toContain("Ali");
    }
  }, LONG);

  it("compare_designs for B reports nothing from A", async () => {
    const r = await callTool("compare_designs", { question: "best_customers" }, 1, tokenB);
    const s = r.body.result.structuredContent;
    expect(s.flat).toEqual([]);
    expect(s.normalized).toEqual([]);
    expect(s.totals.normalized).toBe(0);
    expect(s.anomalies.customersWithMoreThanOneCity).toEqual([]);
  }, LONG);

  it("a company id typed into the arguments is refused, not obeyed", async () => {
    const r = await callTool("answer_business_question", { question: "monthly_revenue", org_id: orgA }, 1, tokenB);
    expect(r.body.error ?? r.body.result?.isError).toBeTruthy();
    expect(orgA).not.toBe(orgB);
  });
});
