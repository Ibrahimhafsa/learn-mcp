# Step 05 notes

**Live MCP URL:** (to come, after the first deploy: https://learn-mcp-step-05.hafsagenics381.workers.dev/mcp)

Defence video: (link to come)

## What was built so far

Neon Postgres is now the business database. D1 stays for sign-in only. The sales data lives in Neon, and every row belongs to one company (`org_id`).

| Piece | Where |
| --- | --- |
| Migration runner | `db/migrate.ts` (`npm run db:migrate -- dev`) |
| Numbered migrations | `db/migrations/0001` to `0004` |
| Sample data (a made-up year, 2025) | `db/sample-sales.ts` |
| Seed script, per company | `db/seed.ts` and `db/seed-lib.ts` (`npm run db:seed -- dev --org <orgId>`) |
| Look around with SQL | `db/sql.ts` (`npm run db:sql -- dev "select ..."`) |
| Tests on the real database | `test/db-schema.test.ts` |

Connection strings are in git-ignored files only: `.dev.vars` (local Worker), `.env.migrate` (owner role, for migrations and the seed) and `.env.test` (tests). Everything so far ran on the `step-05-dev` branch.

## Tables, rows and keys, using our own tables

- A **table** is a grid. `customers` is one table; each **column** is one kind of fact (`name`, `email`, `city`).
- A **row** is one record: one customer. Ali Traders is one row in `customers`.
- A **primary key** identifies a row and cannot repeat. In `customers` it is `(org_id, id)`: the company and the customer's number. The company is part of every key, so two companies can each have their own customer number 1.
- A **foreign key** is a column that must match a row in another table. `orders.customer_id` must be the `id` of a real customer **in the same company**, because the foreign key is `(org_id, customer_id)`. The database refuses an order for a customer that does not exist, or one that belongs to another company.
- A **unique** constraint forbids repeats of something that is not the key: `(org_id, email)` means one customer per email address per company.
- **NOT NULL** and **CHECK** constraints stop nonsense: no empty names, no email without `@`, no quantity of 0, no negative price.

## The messy spreadsheet (`staging.flat_sales`)

One row per order line, with the customer's name, email and city and the product's name, category and price repeated on every row. It was loaded as text, the way a spreadsheet holds it.

I put three flaws in the data on purpose:

- Ali Traders moved from Lahore to Faisalabad in July, but the old rows were never updated (one customer, two cities).
- Four rows squeeze several products into one cell, like `Cashews 500g; Wheat Flour 10kg; Dish Soap 1L`.
- Zeenat Stores placed exactly one order, and it was the only sale of Hing Powder.

### The three anomalies, shown with real queries

**Update anomaly.** The customer's city lives on many rows, so a change can be made in only some of them. Today Ali Traders already has two cities across 29 rows. Then I "moved" Karachi Foods by editing one row (rolled back afterwards):

```
customer_email           cities                   rows
orders@karachifoods.pk   [ 'Karachi', 'Lahore' ]  51
```

In the 3NF design the city is stored once in `customers`, so there is one row to change and nothing to disagree with.

**Insert anomaly.** You cannot record a new product before someone buys it, because every row needs an order:

```
insert into staging.flat_sales (org_id, sheet_row, product_name, category, unit_price) values (..., 'Saffron 5g', ...)
ERROR: null value in column "order_ref" of relation "flat_sales" violates not-null constraint
```

In the 3NF design `products` stands alone, so `Saffron 5g` goes in with no order.

**Delete anomaly.** Cancelling Zeenat Stores' only order and deleting its row erased both facts:

```
rows_naming_zeenat   rows_naming_hing_powder
0                    0
```

In the 3NF design, deleting the order leaves `customer_still_there = 1` and `product_still_there = 1`.

## Normalizing, one form at a time

### 1NF: one value per cell (migration `0002`)

- **Rule:** every cell holds one value, and there are no repeating groups.
- **What breaks it:** `product_name`, `category`, `unit_price` and `quantity` in the four squeezed rows, where `;` separates several values in one cell.
- **Fix:** `staging.sales_1nf`, one row per order line with real numbers. Key: `(org_id, order_ref, line_no)`. The four squeezed rows become 11 lines, so 658 spreadsheet rows become 665 lines.

### 2NF: every column depends on the whole key (migration `0003`)

- **Rule:** when the key has several columns, each other column depends on all of them, not just part.
- **What breaks it:** the key of `sales_1nf` is `(org_id, order_ref, line_no)`. `order_date` and the three `customer_*` columns depend on `order_ref` alone. `category` depends on `product_name` alone.
- **Fix:** three tables: `orders_2nf` (facts about an order), `products_2nf` (facts about a product) and `order_lines_2nf` (what is left, with foreign keys to the other two).

### 3NF: no column depends on another non-key column (migration `0004`)

- **Rule:** each fact is stored once, in the table of the thing it describes.
- **What breaks it:** in `orders_2nf`, `customer_name` and `customer_city` are facts about the customer, determined by `customer_email`, which is not the key. In `products_2nf` the category name is repeated per product. (Strictly, a plain label is not a 3NF violation. Splitting it out is a design choice with the same benefit: spelled once, renamed in one place, and it can exist before any product is in it.)
- **Fix:** `categories`, `customers`, `products`, `orders` and `order_items`. Where the spreadsheet gave a customer two cities, the seed keeps the city from their most recent order.

### The copy kept on purpose: `order_items.unit_price`

`products.list_price` is today's catalogue price. `order_items.unit_price` is what was charged on that sale. That repeats a fact, so it breaks 3NF deliberately. If the catalogue goes up, an old invoice must still add up to what the customer paid. The test checks it: Almonds 1kg now lists at 3520, and its order lines hold both 3200 (before July) and 3520 (after).

## The final design

```mermaid
erDiagram
    categories ||--o{ products : "has"
    customers  ||--o{ orders   : "places"
    orders     ||--|{ order_items : "contains"
    products   ||--o{ order_items : "sold as"

    categories {
        text org_id PK
        bigint id PK
        text name "unique per company"
    }
    customers {
        text org_id PK
        bigint id PK
        text name
        text email "unique per company"
        text city
    }
    products {
        text org_id PK
        bigint id PK
        bigint category_id FK
        text name "unique per company"
        numeric list_price "today's catalogue price"
    }
    orders {
        text org_id PK
        bigint id PK
        text order_ref "unique per company"
        bigint customer_id FK
        date order_date
    }
    order_items {
        text org_id PK
        bigint order_id PK
        int line_no PK
        bigint product_id FK
        int quantity
        numeric unit_price "copy on purpose: price at the time of sale"
    }
```

Every foreign key includes `org_id`, for example `(org_id, customer_id) -> customers (org_id, id)`. A row can never point at another company's row. The tests try it, and the database refuses.

## Migrations and the seed

- `npm run db:migrate -- dev` applies the numbered files in order, once each, and records them in `schema_migrations` with a checksum. Each file runs in one transaction. A file that already ran must not change; fix mistakes with a new migration.
- The migrations make the structure only, because company IDs are created at sign-in and a migration cannot know them. `npm run db:seed -- dev --org <orgId>` loads the sample sales into one company and runs the 1NF, 2NF and 3NF data moves. It can be run again safely (every statement skips what exists), and `--reset` clears a company first.
- The seed for a real company needs its ID from the sign-in database: `member.organizationId`.

## Finding: the app role was too powerful, and the fix

The first tests caught that `stockroom_app`, created in the Neon console, could write. Roles made in the console join Neon's `neon_superuser` group, which gives `BYPASSRLS`, `CREATEROLE`, `CREATEDB` and read and write on everything. That would also switch off row-level security in step 6. The owner role cannot remove that membership, and cannot drop that role either.

The fix:

- The server now connects as **`stockroom_reader`**, created with `CREATE ROLE` in SQL by the owner: no superuser, no `BYPASSRLS`, no create rights, no group membership. All grants are `SELECT` only.
- **Migration 0001 starts with a guard.** It stops the whole run if `stockroom_reader` is missing, or has any of those powers, or belongs to another role. I checked it by pointing the same guard at the old console role, and it refused it.
- A test (`the app role can only read`) checks the role's properties and that it cannot insert, update, delete, truncate, create or read the migration table.
- To create the role on another branch (the password is yours to choose, and it never goes in a file in git): `CREATE ROLE stockroom_reader LOGIN PASSWORD '...' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;`

## Reflection

-
-
-
