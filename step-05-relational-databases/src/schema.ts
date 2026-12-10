// What describe_schema reports: the design of the sales database, read from
// Postgres's own catalog, plus how many rows the CALLER'S company has in each table.
// The table list is fixed here, so the model cannot ask about any other table.

export const TABLES = [
  { name: "staging.flat_sales", stage: "raw spreadsheet" },
  { name: "staging.sales_1nf", stage: "1NF" },
  { name: "staging.orders_2nf", stage: "2NF" },
  { name: "staging.products_2nf", stage: "2NF" },
  { name: "staging.order_lines_2nf", stage: "2NF" },
  { name: "public.categories", stage: "3NF" },
  { name: "public.customers", stage: "3NF" },
  { name: "public.products", stage: "3NF" },
  { name: "public.orders", stage: "3NF" },
  { name: "public.order_items", stage: "3NF" },
] as const;

export const TABLE_NAMES: string[] = TABLES.map((t) => t.name);

// Columns of the fixed tables ($1 = the table list). This is the design, not any
// company's data, so it does not filter by company.
export const COLUMNS_SQL = `
  SELECT n.nspname || '.' || c.relname AS "table", a.attname AS name,
         format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable
    FROM pg_attribute a
    JOIN pg_class c     ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE a.attnum > 0 AND NOT a.attisdropped AND c.relkind = 'r'
     AND n.nspname || '.' || c.relname = ANY($1::text[])
   ORDER BY 1, a.attnum`;

// Primary, foreign, unique and check constraints, as Postgres writes them.
export const CONSTRAINTS_SQL = `
  SELECT n.nspname || '.' || c.relname AS "table", k.conname AS name, k.contype AS kind,
         pg_get_constraintdef(k.oid) AS definition
    FROM pg_constraint k
    JOIN pg_class c     ON c.oid = k.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE k.contype IN ('p', 'f', 'u', 'c')
     AND n.nspname || '.' || c.relname = ANY($1::text[])
   ORDER BY 1, k.contype, k.conname`;

// One row per table: how many rows THIS company has ($1 = the company).
export const ROW_COUNTS_SQL = TABLES.map(
  (t) => `SELECT '${t.name}' AS "table", count(*)::int AS rows FROM ${t.name} WHERE org_id = $1`,
).join(" UNION ALL ");
