-- 0004: THIRD NORMAL FORM (3NF), the real tables
--
-- The rule: no column may depend on another NON-key column. Each fact is stored
-- once, in the table of the thing it describes.
--
-- What breaks it in staging.orders_2nf:
--   customer_name and customer_city are facts about the CUSTOMER, and they are
--   determined by customer_email, which is not the key (order_ref is). So a
--   customer's city is repeated on every one of their orders, and one move to a
--   new city must be fixed in many rows.
-- And in staging.products_2nf: the category is spelled out on every product. A
--   category stored once, in its own table, cannot be spelled two ways, can be
--   renamed in one place, and can exist before any product is in it. (Strictly,
--   a plain label is not a 3NF violation; this is a design choice that removes the
--   same kind of repetition.)
--
-- The fix: customers, categories, products, orders, order_items.
--
-- Every table is OWNED by a company: org_id comes first in every primary key,
-- unique key and foreign key. That has two effects. Two companies can each have a
-- customer with the same email. And a row can never point at another company's
-- row, because the foreign key would fail: the database itself enforces it.
--
-- "id ... GENERATED ALWAYS AS IDENTITY" means the database numbers new rows (1, 2, 3 ...).

CREATE TABLE public.categories (
  org_id text   NOT NULL,
  id     bigint GENERATED ALWAYS AS IDENTITY,
  name   text   NOT NULL,
  CONSTRAINT categories_pkey PRIMARY KEY (org_id, id),
  CONSTRAINT categories_name_unique UNIQUE (org_id, name),
  CONSTRAINT categories_org_not_blank  CHECK (org_id <> ''),
  CONSTRAINT categories_name_not_blank CHECK (btrim(name) <> '')
);

CREATE TABLE public.customers (
  org_id text   NOT NULL,
  id     bigint GENERATED ALWAYS AS IDENTITY,
  name   text   NOT NULL,
  email  text   NOT NULL,
  city   text   NOT NULL,   -- stored ONCE, so a customer cannot have two cities
  CONSTRAINT customers_pkey PRIMARY KEY (org_id, id),
  CONSTRAINT customers_email_unique UNIQUE (org_id, email),
  CONSTRAINT customers_org_not_blank  CHECK (org_id <> ''),
  CONSTRAINT customers_name_not_blank CHECK (btrim(name) <> ''),
  CONSTRAINT customers_city_not_blank CHECK (btrim(city) <> ''),
  CONSTRAINT customers_email_has_at   CHECK (email LIKE '%_@_%')
);

CREATE TABLE public.products (
  org_id      text          NOT NULL,
  id          bigint        GENERATED ALWAYS AS IDENTITY,
  category_id bigint        NOT NULL,
  name        text          NOT NULL,
  list_price  numeric(12,2) NOT NULL,   -- the catalogue price today; it may change
  CONSTRAINT products_pkey PRIMARY KEY (org_id, id),
  CONSTRAINT products_name_unique UNIQUE (org_id, name),
  CONSTRAINT products_category_fk FOREIGN KEY (org_id, category_id)
    REFERENCES public.categories (org_id, id),
  CONSTRAINT products_org_not_blank  CHECK (org_id <> ''),
  CONSTRAINT products_name_not_blank CHECK (btrim(name) <> ''),
  CONSTRAINT products_price_ok       CHECK (list_price >= 0)
);

CREATE TABLE public.orders (
  org_id      text   NOT NULL,
  id          bigint GENERATED ALWAYS AS IDENTITY,
  order_ref   text   NOT NULL,
  customer_id bigint NOT NULL,
  order_date  date   NOT NULL,
  CONSTRAINT orders_pkey PRIMARY KEY (org_id, id),
  CONSTRAINT orders_ref_unique UNIQUE (org_id, order_ref),
  CONSTRAINT orders_customer_fk FOREIGN KEY (org_id, customer_id)
    REFERENCES public.customers (org_id, id),
  CONSTRAINT orders_org_not_blank CHECK (org_id <> ''),
  CONSTRAINT orders_ref_not_blank CHECK (btrim(order_ref) <> '')
);

-- One row per product on an order. unit_price here is a COPY ON PURPOSE.
--
-- It breaks 3NF deliberately: the product's price is also in products.list_price.
-- But list_price is TODAY's price and changes over time, while unit_price is the
-- price that was charged on THIS sale. If the catalogue goes up 10 percent, last
-- March's invoice must still add up to what the customer paid. So the sale keeps
-- its own copy, a fact about the sale and not about the product.
CREATE TABLE public.order_items (
  org_id     text          NOT NULL,
  order_id   bigint        NOT NULL,
  line_no    integer       NOT NULL,
  product_id bigint        NOT NULL,
  quantity   integer       NOT NULL,
  unit_price numeric(12,2) NOT NULL,
  CONSTRAINT order_items_pkey PRIMARY KEY (org_id, order_id, line_no),
  CONSTRAINT order_items_order_fk FOREIGN KEY (org_id, order_id)
    REFERENCES public.orders (org_id, id),
  CONSTRAINT order_items_product_fk FOREIGN KEY (org_id, product_id)
    REFERENCES public.products (org_id, id),
  CONSTRAINT order_items_org_not_blank CHECK (org_id <> ''),
  CONSTRAINT order_items_line_positive CHECK (line_no > 0),
  CONSTRAINT order_items_qty_positive  CHECK (quantity > 0),
  CONSTRAINT order_items_price_ok      CHECK (unit_price >= 0)
);

-- Indexes make the common lookups fast. Each starts with org_id, so a company's
-- rows are found together.
CREATE INDEX products_category_idx   ON public.products    (org_id, category_id);
CREATE INDEX orders_customer_idx     ON public.orders      (org_id, customer_id);
CREATE INDEX orders_date_idx         ON public.orders      (org_id, order_date);
CREATE INDEX order_items_product_idx ON public.order_items (org_id, product_id);

-- The server's role may only read. It cannot insert, update, delete or alter.
GRANT USAGE ON SCHEMA public TO stockroom_reader;
GRANT SELECT ON public.categories, public.customers, public.products,
                public.orders, public.order_items TO stockroom_reader;
