-- 0003: SECOND NORMAL FORM (2NF)
--
-- The rule: when the key has several columns, every other column must depend on
-- the WHOLE key, not on just part of it.
--
-- What breaks it in staging.sales_1nf, whose key is (org_id, order_ref, line_no):
--   * order_date, customer_name, customer_email, customer_city depend on
--     order_ref ALONE. They are the same on every line of an order, so they are
--     repeated once per line.
--   * category (and the price list) depend on product_name ALONE. They are the
--     same on every line, of every order, that sells that product.
-- Partial dependencies like these are where update anomalies come from.
--
-- The fix: split into three tables, each fact stored where its key lives.

-- Facts about an ORDER, keyed by the order alone.
CREATE TABLE staging.orders_2nf (
  org_id         text NOT NULL,
  order_ref      text NOT NULL,
  order_date     date NOT NULL,
  customer_name  text NOT NULL,
  customer_email text NOT NULL,
  customer_city  text NOT NULL,
  CONSTRAINT orders_2nf_pkey PRIMARY KEY (org_id, order_ref)
);

-- Facts about a PRODUCT, keyed by the product alone.
CREATE TABLE staging.products_2nf (
  org_id     text          NOT NULL,
  product_name text        NOT NULL,
  category   text          NOT NULL,
  list_price numeric(12,2) NOT NULL,   -- today's catalogue price
  CONSTRAINT products_2nf_pkey PRIMARY KEY (org_id, product_name),
  CONSTRAINT products_2nf_price_ok CHECK (list_price >= 0)
);

-- What is left: one row per line, naming the order and the product it points to.
-- A FOREIGN KEY is a column that must match a row in another table, so a line
-- cannot name an order or a product that does not exist. The company is part of
-- each foreign key, so a line can never point at another company's order.
CREATE TABLE staging.order_lines_2nf (
  org_id       text          NOT NULL,
  order_ref    text          NOT NULL,
  line_no      integer       NOT NULL,
  product_name text          NOT NULL,
  quantity     integer       NOT NULL,
  unit_price   numeric(12,2) NOT NULL,   -- the price on THIS sale
  CONSTRAINT order_lines_2nf_pkey PRIMARY KEY (org_id, order_ref, line_no),
  CONSTRAINT order_lines_2nf_order_fk   FOREIGN KEY (org_id, order_ref)
    REFERENCES staging.orders_2nf (org_id, order_ref),
  CONSTRAINT order_lines_2nf_product_fk FOREIGN KEY (org_id, product_name)
    REFERENCES staging.products_2nf (org_id, product_name),
  CONSTRAINT order_lines_2nf_qty_positive CHECK (quantity > 0),
  CONSTRAINT order_lines_2nf_price_ok     CHECK (unit_price >= 0)
);

GRANT SELECT ON staging.orders_2nf, staging.products_2nf, staging.order_lines_2nf TO stockroom_reader;
