-- 0001: the messy spreadsheet, kept exactly as it arrived.
--
-- A TABLE is a grid: each COLUMN is one kind of fact (a city, a price) and each
-- ROW is one record. A PRIMARY KEY is the column(s) that identify a row, so no
-- two rows can share it. Here the spreadsheet's row number identifies a row,
-- and (like every table in this step) the company comes first in the key.

-- GUARD: the Worker connects as the role "stockroom_reader", and the tools only read.
-- That promise is only true if the role is a plain one. A role made in the Neon
-- CONSOLE is put in the "neon_superuser" group and can write to everything, even
-- ignore row-level security. So refuse to continue unless the role exists and is
-- plain. Create it with SQL, as the owner (the password is chosen by you):
--     CREATE ROLE stockroom_reader LOGIN PASSWORD '...' NOSUPERUSER NOCREATEDB
--       NOCREATEROLE NOREPLICATION NOBYPASSRLS;
DO $guard$
DECLARE r pg_roles%ROWTYPE;
BEGIN
  SELECT * INTO r FROM pg_roles WHERE rolname = 'stockroom_reader';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Role stockroom_reader does not exist. Create it with SQL (see the top of 0001_flat_sales.sql), not in the Neon console.';
  END IF;
  IF r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
     OR EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid) THEN
    RAISE EXCEPTION 'Role stockroom_reader is too powerful (it can bypass row-level security, create roles or databases, or belongs to another role such as neon_superuser). Create it with SQL instead of the Neon console.';
  END IF;
END
$guard$;

-- A schema is a folder for tables. "staging" is the loading dock: raw data waits
-- here before it is cleaned up into the real tables in "public".
CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE staging.flat_sales (
  org_id         text    NOT NULL,   -- the company that owns this row (from the sign-in token)
  sheet_row      integer NOT NULL,   -- which row of the spreadsheet this was
  order_ref      text    NOT NULL,   -- e.g. SO-2025-0042 (repeats once per order line)
  order_date     date    NOT NULL,
  customer_name  text    NOT NULL,   -- repeated on every row of every order
  customer_email text    NOT NULL,
  customer_city  text    NOT NULL,
  product_name   text    NOT NULL,   -- repeated on every row that sells this product
  category       text    NOT NULL,
  -- Text on purpose. A spreadsheet cell holds whatever someone typed, including
  -- "1850.00; 1250.00" when two products were squeezed into one cell.
  unit_price     text    NOT NULL,
  quantity       text    NOT NULL,
  CONSTRAINT flat_sales_pkey PRIMARY KEY (org_id, sheet_row),
  CONSTRAINT flat_sales_org_not_blank CHECK (org_id <> '')
);

-- The server's database role (stockroom_reader) may only READ. USAGE lets it see inside the schema.
GRANT USAGE ON SCHEMA staging TO stockroom_reader;
GRANT SELECT ON staging.flat_sales TO stockroom_reader;
