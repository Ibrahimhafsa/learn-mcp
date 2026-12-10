-- 0002: FIRST NORMAL FORM (1NF)
--
-- The rule: every cell holds ONE value, and there are no repeating groups.
--
-- What breaks it in staging.flat_sales: a few rows squeeze several products into
-- one cell, with ";" between them, in four columns at once:
--     product_name = 'Almonds 1kg; Cashews 500g'
--     category     = 'Dry Fruits; Dry Fruits'
--     unit_price   = '3200.00; 2400.00'
--     quantity     = '2; 1'
-- You cannot add them up, filter them, or join them: SQL sees one piece of text.
--
-- The fix: one row per order LINE, with real numbers. The key becomes
-- (company, order, line number): a line is identified by which order it is in
-- and its position in that order. The data is moved in by the seed script.
CREATE TABLE staging.sales_1nf (
  org_id         text          NOT NULL,
  order_ref      text          NOT NULL,
  line_no        integer       NOT NULL,
  order_date     date          NOT NULL,
  customer_name  text          NOT NULL,
  customer_email text          NOT NULL,
  customer_city  text          NOT NULL,
  product_name   text          NOT NULL,
  category       text          NOT NULL,
  unit_price     numeric(12,2) NOT NULL,   -- a real number now (rupees)
  quantity       integer       NOT NULL,   -- a real whole number now
  CONSTRAINT sales_1nf_pkey PRIMARY KEY (org_id, order_ref, line_no),
  CONSTRAINT sales_1nf_line_positive CHECK (line_no > 0),
  CONSTRAINT sales_1nf_qty_positive  CHECK (quantity > 0),
  CONSTRAINT sales_1nf_price_ok      CHECK (unit_price >= 0)
);

GRANT SELECT ON staging.sales_1nf TO stockroom_reader;
