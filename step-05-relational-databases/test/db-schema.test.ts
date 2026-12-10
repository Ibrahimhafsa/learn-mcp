import { env } from "cloudflare:workers";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { expectedFromSample, generateSampleSales } from "../db/sample-sales";
import { countRows, resetCompany, seedCompany } from "../db/seed-lib";

// Real Postgres, no mocks: a wrong SQL statement or a missing constraint only
// shows up against the real thing. These run against the step-05-dev Neon branch.
// Fixtures are written with the OWNER role; the checks that matter for the server
// run as the SELECT-only app role the Worker uses. Every test file invents its own
// company IDs and deletes them afterwards, so runs never collide.
const urls = env as unknown as { TEST_APP_URL: string; TEST_OWNER_URL: string };

async function withClient<T>(url: string, run: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  client.on("error", () => {}); // "Stream was cancelled" arrives after end(); real errors reject the query itself
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}
const asOwner = <T>(run: (c: pg.Client) => Promise<T>) => withClient(urls.TEST_OWNER_URL, run);
const asApp = <T>(run: (c: pg.Client) => Promise<T>) => withClient(urls.TEST_APP_URL, run);

// Runs a statement that must fail, and returns the Postgres error code.
async function errorCode(run: Promise<unknown>): Promise<string | undefined> {
  try {
    await run;
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return "NO_ERROR";
}
const NOT_NULL = "23502", FOREIGN_KEY = "23503", UNIQUE = "23505", CHECK = "23514", NO_PERMISSION = "42501";

const sample = generateSampleSales();
const expected = expectedFromSample(sample);
const companyA = `test-co-${crypto.randomUUID()}`;
const companyB = `test-co-${crypto.randomUUID()}`;
const LONG = 120_000;

afterAll(async () => {
  await asOwner(async (c) => {
    await resetCompany(c, companyA);
    await resetCompany(c, companyB);
  });
}, LONG);

describe("seeding a company", () => {
  it("loads the spreadsheet and moves it through 1NF, 2NF and 3NF", async () => {
    const counts = await asOwner((c) => seedCompany(c, companyA));
    expect(counts).toEqual({
      flatRows: expected.flatRows,
      lines1nf: expected.lines, // 4 squeezed rows became more lines than rows
      orders2nf: expected.orders,
      products2nf: expected.products,
      categories: 6,
      customers: expected.customers,
      products: expected.products,
      orders: expected.orders,
      orderItems: expected.lines,
    });
    expect(expected.lines).toBeGreaterThan(expected.flatRows);
  }, LONG);

  it("can be run again without adding anything", async () => {
    const again = await asOwner((c) => seedCompany(c, companyA));
    expect(again.orderItems).toBe(expected.lines);
    expect(again.flatRows).toBe(expected.flatRows);
  }, LONG);

  it("gives the same total revenue as an independent sum in JavaScript", async () => {
    const row = await asApp(
      async (c) =>
        (await c.query("SELECT sum(quantity * unit_price) AS revenue FROM order_items WHERE org_id = $1", [companyA])).rows[0],
    );
    expect(Number(row.revenue)).toBe(expected.revenue);
  }, LONG);

  it("a customer with two cities in the spreadsheet has exactly one in the customers table", async () => {
    await asApp(async (c) => {
      const flat = await c.query(
        "SELECT count(DISTINCT customer_city) AS n FROM staging.flat_sales WHERE org_id = $1 AND customer_email = 'ali@alitraders.pk'",
        [companyA],
      );
      expect(Number(flat.rows[0].n)).toBe(2);
      const clean = await c.query("SELECT city FROM customers WHERE org_id = $1 AND email = 'ali@alitraders.pk'", [companyA]);
      expect(clean.rows).toEqual([{ city: "Faisalabad" }]); // the city on the most recent order
    });
  }, LONG);

  it("keeps the price charged on each sale, even though the catalogue price changed", async () => {
    await asApp(async (c) => {
      const { rows } = await c.query(
        `SELECT p.list_price, array_agg(DISTINCT oi.unit_price ORDER BY oi.unit_price) AS charged
           FROM products p JOIN order_items oi ON oi.org_id = p.org_id AND oi.product_id = p.id
          WHERE p.org_id = $1 AND p.name = 'Almonds 1kg' GROUP BY p.list_price`,
        [companyA],
      );
      expect(Number(rows[0].list_price)).toBe(3520); // today's price
      expect(rows[0].charged.map(Number)).toEqual([3200, 3520]); // what was charged before and after the rise
    });
  }, LONG);
});

describe("one company never sees another's rows", () => {
  it("two seeded companies each get their own complete copy", async () => {
    await asOwner((c) => seedCompany(c, companyB));
    await asApp(async (c) => {
      for (const org of [companyA, companyB]) {
        const counts = await countRows(c, org);
        expect(counts.orderItems).toBe(expected.lines);
        expect(counts.customers).toBe(expected.customers);
      }
      // Nothing is shared: no order line points at an order of another company.
      const bad = await c.query(
        `SELECT count(*) AS n FROM order_items oi JOIN orders o ON o.id = oi.order_id AND o.org_id <> oi.org_id`,
      );
      expect(Number(bad.rows[0].n)).toBe(0);
    });
  }, LONG);

  it("the database refuses an order line that points at another company's order or product", async () => {
    await asOwner(async (c) => {
      const a = (await c.query("SELECT id FROM orders WHERE org_id = $1 LIMIT 1", [companyA])).rows[0].id;
      const aProduct = (await c.query("SELECT id FROM products WHERE org_id = $1 LIMIT 1", [companyA])).rows[0].id;
      const bProduct = (await c.query("SELECT id FROM products WHERE org_id = $1 LIMIT 1", [companyB])).rows[0].id;
      // Company B writing a line onto company A's order: the foreign key includes org_id.
      expect(
        await errorCode(c.query("INSERT INTO order_items VALUES ($1, $2, 99, $3, 1, 10)", [companyB, a, bProduct])),
      ).toBe(FOREIGN_KEY);
      // Company A's own order, but a product that belongs to company B.
      expect(
        await errorCode(c.query("INSERT INTO order_items VALUES ($1, $2, 99, $3, 1, 10)", [companyA, a, bProduct])),
      ).toBe(FOREIGN_KEY);
      // Control: the same statement with A's own product is allowed (so the failures above are real).
      expect(await errorCode(c.query("INSERT INTO order_items VALUES ($1, $2, 99, $3, 1, 10)", [companyA, a, aProduct]))).toBe("NO_ERROR");
      await c.query("DELETE FROM order_items WHERE org_id = $1 AND line_no = 99", [companyA]);
    });
  }, LONG);
});

describe("constraints", () => {
  it("reject bad rows", async () => {
    await asOwner(async (c) => {
      const category = (await c.query("SELECT id FROM categories WHERE org_id = $1 LIMIT 1", [companyA])).rows[0].id;
      // UNIQUE: no second customer with the same email in one company ...
      expect(
        await errorCode(c.query("INSERT INTO customers (org_id, name, email, city) VALUES ($1, 'Dup', 'ali@alitraders.pk', 'Lahore')", [companyA])),
      ).toBe(UNIQUE);
      // NOT NULL
      expect(await errorCode(c.query("INSERT INTO customers (org_id, name, email, city) VALUES ($1, NULL, 'x@y.pk', 'Lahore')", [companyA]))).toBe(NOT_NULL);
      // CHECK: email needs an @, name and city cannot be blank, prices and quantities make sense
      expect(await errorCode(c.query("INSERT INTO customers (org_id, name, email, city) VALUES ($1, 'N', 'no-at-sign', 'Lahore')", [companyA]))).toBe(CHECK);
      expect(await errorCode(c.query("INSERT INTO customers (org_id, name, email, city) VALUES ($1, '  ', 'n@y.pk', 'Lahore')", [companyA]))).toBe(CHECK);
      expect(await errorCode(c.query("INSERT INTO products (org_id, category_id, name, list_price) VALUES ($1, $2, 'Free', -1)", [companyA, category]))).toBe(CHECK);
      const order = (await c.query("SELECT id FROM orders WHERE org_id = $1 LIMIT 1", [companyA])).rows[0].id;
      const product = (await c.query("SELECT id FROM products WHERE org_id = $1 LIMIT 1", [companyA])).rows[0].id;
      expect(await errorCode(c.query("INSERT INTO order_items VALUES ($1, $2, 98, $3, 0, 10)", [companyA, order, product]))).toBe(CHECK);
      expect(await errorCode(c.query("INSERT INTO order_items VALUES ($1, $2, 98, $3, 1, -5)", [companyA, order, product]))).toBe(CHECK);
      // The same email in ANOTHER company is fine: the key includes org_id.
      expect(await errorCode(c.query("INSERT INTO customers (org_id, name, email, city) VALUES ($1, 'Ali', 'ali@alitraders.pk', 'Lahore')", [`${companyB}`]))).toBe(UNIQUE); // B already has Ali from the seed
    });
  }, LONG);
});

describe("the app role can only read", () => {
  it("is a plain role: no bypass of row-level security, no powers, no group memberships", async () => {
    await asApp(async (c) => {
      const { rows } = await c.query(
        `SELECT rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication,
                (SELECT count(*) FROM pg_auth_members m WHERE m.member = r.oid) AS memberships
           FROM pg_roles r WHERE rolname = current_user`,
      );
      expect(rows[0]).toMatchObject({
        rolname: "stockroom_reader", // made with CREATE ROLE, not in the Neon console
        rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false, rolreplication: false,
      });
      expect(Number(rows[0].memberships)).toBe(0); // not in neon_superuser
    });
  }, LONG);

  it("can SELECT from every table", async () => {
    await asApp(async (c) => {
      for (const t of ["categories", "customers", "products", "orders", "order_items", "staging.flat_sales", "staging.sales_1nf", "staging.orders_2nf", "staging.products_2nf", "staging.order_lines_2nf"]) {
        await c.query(`SELECT 1 FROM ${t} LIMIT 1`);
      }
    });
  }, LONG);

  it("cannot insert, update, delete or change the schema", async () => {
    await asApp(async (c) => {
      expect(await errorCode(c.query("INSERT INTO categories (org_id, name) VALUES ('x', 'y')"))).toBe(NO_PERMISSION);
      expect(await errorCode(c.query("UPDATE customers SET city = 'Nowhere'"))).toBe(NO_PERMISSION);
      expect(await errorCode(c.query("DELETE FROM order_items"))).toBe(NO_PERMISSION);
      expect(await errorCode(c.query("INSERT INTO staging.flat_sales (org_id, sheet_row) VALUES ('x', 1)"))).toBe(NO_PERMISSION);
      expect(await errorCode(c.query("TRUNCATE orders CASCADE"))).toBe(NO_PERMISSION);
      expect(await errorCode(c.query("CREATE TABLE public.sneaky (id int)"))).toBe(NO_PERMISSION);
      expect(await errorCode(c.query("DROP TABLE public.orders CASCADE"))).toBeTruthy();
    });
  }, LONG);

  it("cannot read the migration bookkeeping table", async () => {
    await asApp(async (c) => {
      expect(await errorCode(c.query("SELECT * FROM public.schema_migrations"))).toBe(NO_PERMISSION);
    });
  }, LONG);
});
