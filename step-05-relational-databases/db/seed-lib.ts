// Loads the sample sales into ONE company and moves them through the normal
// forms. Safe to run again: every statement skips what is already there.
//
// This file only talks to the database through a pg Client you give it, so the
// command-line script (seed.ts) and the tests use exactly the same code.
import type { Client } from "pg";
import { generateSampleSales } from "./sample-sales.ts";

export interface SeedCounts {
  flatRows: number;
  lines1nf: number;
  orders2nf: number;
  products2nf: number;
  categories: number;
  customers: number;
  products: number;
  orders: number;
  orderItems: number;
}

// $1 below is always the company. Nothing here ever touches another company's rows.
const STEPS: { title: string; sql: string }[] = [
  {
    title: "1NF: split cells that hold several products into one row per order line",
    // For each spreadsheet row, cut the four cells at every ";" (string_to_array),
    // then lay the pieces side by side (unnest ... WITH ORDINALITY gives each piece
    // its position). A normal row has one piece, so it stays one row; a squeezed
    // row becomes one row per product. trim() removes stray spaces and the ::numeric
    // and ::integer casts turn the text into real numbers. row_number() then numbers
    // the lines inside each order (1, 2, 3 ...). ON CONFLICT DO NOTHING means "if
    // this line is already there, leave it".
    sql: `
      INSERT INTO staging.sales_1nf
        (org_id, order_ref, line_no, order_date, customer_name, customer_email, customer_city,
         product_name, category, unit_price, quantity)
      SELECT f.org_id, f.order_ref,
             row_number() OVER (PARTITION BY f.org_id, f.order_ref ORDER BY f.sheet_row, item.pos),
             f.order_date, f.customer_name, f.customer_email, f.customer_city,
             btrim(item.product_name), btrim(item.category),
             btrim(item.unit_price)::numeric, btrim(item.quantity)::integer
        FROM staging.flat_sales f
       CROSS JOIN LATERAL unnest(
               string_to_array(f.product_name, ';'), string_to_array(f.category, ';'),
               string_to_array(f.unit_price,   ';'), string_to_array(f.quantity, ';')
             ) WITH ORDINALITY AS item(product_name, category, unit_price, quantity, pos)
       WHERE f.org_id = $1
      ON CONFLICT DO NOTHING`,
  },
  {
    title: "2NF: one row per order (facts that depend on the order alone)",
    // Every line of an order repeats the same order facts. DISTINCT ON (order_ref)
    // keeps one row per order, the first line's copy.
    sql: `
      INSERT INTO staging.orders_2nf (org_id, order_ref, order_date, customer_name, customer_email, customer_city)
      SELECT DISTINCT ON (order_ref)
             org_id, order_ref, order_date, customer_name, customer_email, customer_city
        FROM staging.sales_1nf
       WHERE org_id = $1
       ORDER BY order_ref, line_no
      ON CONFLICT DO NOTHING`,
  },
  {
    title: "2NF: one row per product (facts that depend on the product alone)",
    // A product appears on many lines. We keep one row per product, taking the most
    // recent sale (ORDER BY ... DESC, first one wins) so the catalogue price is the
    // latest price charged.
    sql: `
      INSERT INTO staging.products_2nf (org_id, product_name, category, list_price)
      SELECT DISTINCT ON (product_name)
             org_id, product_name, category, unit_price
        FROM staging.sales_1nf
       WHERE org_id = $1
       ORDER BY product_name, order_date DESC, order_ref DESC, line_no DESC
      ON CONFLICT DO NOTHING`,
  },
  {
    title: "2NF: the order lines that point at an order and a product",
    // What remains of each line: which order, which product, how many, at what price.
    sql: `
      INSERT INTO staging.order_lines_2nf (org_id, order_ref, line_no, product_name, quantity, unit_price)
      SELECT org_id, order_ref, line_no, product_name, quantity, unit_price
        FROM staging.sales_1nf
       WHERE org_id = $1
      ON CONFLICT DO NOTHING`,
  },
  {
    title: "3NF: categories, each name stored once",
    sql: `
      INSERT INTO public.categories (org_id, name)
      SELECT DISTINCT org_id, category FROM staging.products_2nf WHERE org_id = $1
      ON CONFLICT (org_id, name) DO NOTHING`,
  },
  {
    title: "3NF: customers, each person stored once with ONE city",
    // The spreadsheet gave Ali Traders two cities. A customer can only have one now,
    // so we keep the details from their most recent order (the newest date first).
    // lower(btrim(email)) makes "Ali@X.pk" and "ali@x.pk" the same customer.
    sql: `
      INSERT INTO public.customers (org_id, name, email, city)
      SELECT DISTINCT ON (lower(btrim(customer_email)))
             org_id, customer_name, lower(btrim(customer_email)), customer_city
        FROM staging.orders_2nf
       WHERE org_id = $1
       ORDER BY lower(btrim(customer_email)), order_date DESC, order_ref DESC
      ON CONFLICT (org_id, email) DO NOTHING`,
  },
  {
    title: "3NF: products, pointing at their category by id",
    // JOIN looks up the category row by name and fetches its id for the foreign key.
    sql: `
      INSERT INTO public.products (org_id, category_id, name, list_price)
      SELECT p.org_id, c.id, p.product_name, p.list_price
        FROM staging.products_2nf p
        JOIN public.categories c ON c.org_id = p.org_id AND c.name = p.category
       WHERE p.org_id = $1
      ON CONFLICT (org_id, name) DO NOTHING`,
  },
  {
    title: "3NF: orders, pointing at their customer by id",
    sql: `
      INSERT INTO public.orders (org_id, order_ref, customer_id, order_date)
      SELECT o.org_id, o.order_ref, c.id, o.order_date
        FROM staging.orders_2nf o
        JOIN public.customers c ON c.org_id = o.org_id AND c.email = lower(btrim(o.customer_email))
       WHERE o.org_id = $1
      ON CONFLICT (org_id, order_ref) DO NOTHING`,
  },
  {
    title: "3NF: order items, pointing at their order and product by id",
    // unit_price is copied from the sale, NOT looked up from the product: it must keep
    // the price that was charged then, even after the catalogue price changes.
    sql: `
      INSERT INTO public.order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
      SELECT l.org_id, o.id, l.line_no, p.id, l.quantity, l.unit_price
        FROM staging.order_lines_2nf l
        JOIN public.orders   o ON o.org_id = l.org_id AND o.order_ref = l.order_ref
        JOIN public.products p ON p.org_id = l.org_id AND p.name = l.product_name
       WHERE l.org_id = $1
      ON CONFLICT DO NOTHING`,
  },
];

// Deleting must go in this order: a row that others point at can only be removed
// after the rows that point at it. (The foreign keys would refuse otherwise.)
const TABLES_CHILDREN_FIRST = [
  "public.order_items", "public.orders", "public.products", "public.customers", "public.categories",
  "staging.order_lines_2nf", "staging.orders_2nf", "staging.products_2nf", "staging.sales_1nf", "staging.flat_sales",
];

export async function resetCompany(client: Client, orgId: string): Promise<void> {
  await client.query("BEGIN");
  try {
    for (const table of TABLES_CHILDREN_FIRST) await client.query(`DELETE FROM ${table} WHERE org_id = $1`, [orgId]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

export async function countRows(client: Client, orgId: string): Promise<SeedCounts> {
  const one = async (table: string) =>
    Number((await client.query(`SELECT count(*) AS n FROM ${table} WHERE org_id = $1`, [orgId])).rows[0].n);
  return {
    flatRows: await one("staging.flat_sales"),
    lines1nf: await one("staging.sales_1nf"),
    orders2nf: await one("staging.orders_2nf"),
    products2nf: await one("staging.products_2nf"),
    categories: await one("public.categories"),
    customers: await one("public.customers"),
    products: await one("public.products"),
    orders: await one("public.orders"),
    orderItems: await one("public.order_items"),
  };
}

export async function seedCompany(client: Client, orgId: string, log: (line: string) => void = () => {}): Promise<SeedCounts> {
  if (!orgId.trim()) throw new Error("A company ID is required.");
  const rows = generateSampleSales();
  await client.query("BEGIN"); // all or nothing: a failure leaves the company untouched
  try {
    // Step 0: the spreadsheet itself. unnest() turns the arrays we pass in into rows,
    // so one statement inserts all of them, each stamped with the company.
    const inserted = await client.query(
      `INSERT INTO staging.flat_sales
         (org_id, sheet_row, order_ref, order_date, customer_name, customer_email, customer_city,
          product_name, category, unit_price, quantity)
       SELECT $1, * FROM unnest($2::int[], $3::text[], $4::date[], $5::text[], $6::text[], $7::text[],
                                $8::text[], $9::text[], $10::text[], $11::text[])
       ON CONFLICT DO NOTHING`,
      [
        orgId,
        rows.map((r) => r.sheetRow), rows.map((r) => r.orderRef), rows.map((r) => r.orderDate),
        rows.map((r) => r.customerName), rows.map((r) => r.customerEmail), rows.map((r) => r.customerCity),
        rows.map((r) => r.productName), rows.map((r) => r.category), rows.map((r) => r.unitPrice), rows.map((r) => r.quantity),
      ],
    );
    log(`spreadsheet: ${inserted.rowCount} new row(s)`);
    for (const step of STEPS) {
      const result = await client.query(step.sql, [orgId]);
      log(`${step.title}: ${result.rowCount} new row(s)`);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
  return countRows(client, orgId);
}
