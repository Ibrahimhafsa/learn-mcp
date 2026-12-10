// The ONLY SQL this server runs for sales questions. The model picks a question by
// NAME and passes a year and a limit as values. It never writes or edits SQL, and
// values travel as parameters, separate from the text.
//
// Every statement follows the same conventions:
//   $1 is ALWAYS the company, taken from the verified token (never from the model)
//   $2 is the optional year (null = all years)
//   $3 is the row limit, only in questions that rank things
//   every table in the statement is filtered by org_id = $1
//   money is rounded to 2 decimals and returned as a number, counts as integers
//
// In this file "Y" stands for the year filter, spelled out in YEAR below.
const YEAR = "($2::int IS NULL OR EXTRACT(YEAR FROM o.order_date)::int = $2::int)";

export interface Question {
  title: string;
  describes: string;
  usesLimit: boolean;
  sql: string;
  // For compare_designs: how to read the answer as "key -> amount", and the same
  // question asked of the flat spreadsheet table (null if the flat table cannot
  // answer it with a simple query).
  compare?: { key: string; value: string; flatSql: string };
}

// The flat table keeps prices and quantities as text, and some cells hold several
// products ("a; b"). A cell like that cannot be turned into a number, so the flat
// versions below leave those rows out. That is exactly the 1NF problem.
const FLAT_AMOUNT =
  "round(sum(CASE WHEN product_name NOT LIKE '%;%' THEN unit_price::numeric * quantity::numeric END), 2)::float8";
const FLAT_YEAR = "($2::int IS NULL OR EXTRACT(YEAR FROM order_date)::int = $2::int)";

export const QUESTIONS = {
  monthly_revenue: {
    title: "Monthly revenue",
    describes: "Revenue and number of orders for each month (a year if given, else the latest 24 months), oldest first.",
    usesLimit: false,
    sql: `SELECT * FROM (
            SELECT to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
                   count(DISTINCT o.id)::int AS orders,
                   round(sum(i.quantity * i.unit_price), 2)::float8 AS revenue
              FROM public.orders o
              JOIN public.order_items i ON i.org_id = o.org_id AND i.order_id = o.id
             WHERE o.org_id = $1 AND ${YEAR}
             GROUP BY 1 ORDER BY 1 DESC LIMIT 24) recent
           ORDER BY month`,
    compare: {
      key: "month",
      value: "revenue",
      flatSql: `SELECT * FROM (
                  SELECT to_char(date_trunc('month', order_date), 'YYYY-MM') AS month, ${FLAT_AMOUNT} AS revenue
                    FROM staging.flat_sales
                   WHERE org_id = $1 AND ${FLAT_YEAR}
                   GROUP BY 1 ORDER BY 1 DESC LIMIT 24) recent
                 ORDER BY month`,
    },
  },
  top_products: {
    title: "Top products by revenue",
    describes: "The products that brought in the most money, with units sold.",
    usesLimit: true,
    sql: `SELECT p.name AS product, c.name AS category,
                 sum(i.quantity)::int AS units,
                 round(sum(i.quantity * i.unit_price), 2)::float8 AS revenue
            FROM public.order_items i
            JOIN public.orders o     ON o.org_id = i.org_id AND o.id = i.order_id
            JOIN public.products p   ON p.org_id = i.org_id AND p.id = i.product_id
            JOIN public.categories c ON c.org_id = p.org_id AND c.id = p.category_id
           WHERE i.org_id = $1 AND ${YEAR}
           GROUP BY p.org_id, p.id, p.name, c.name
           ORDER BY revenue DESC, product LIMIT $3`,
    compare: {
      key: "product",
      value: "revenue",
      flatSql: `SELECT product_name AS product, ${FLAT_AMOUNT} AS revenue
                  FROM staging.flat_sales
                 WHERE org_id = $1 AND product_name NOT LIKE '%;%' AND ${FLAT_YEAR}
                 GROUP BY product_name ORDER BY revenue DESC, product LIMIT $3`,
    },
  },
  best_customers: {
    title: "Best customers by revenue",
    describes: "The customers who spent the most, with their city and number of orders.",
    usesLimit: true,
    sql: `SELECT cu.name AS customer, cu.city AS city,
                 count(DISTINCT o.id)::int AS orders,
                 round(sum(i.quantity * i.unit_price), 2)::float8 AS revenue
            FROM public.customers cu
            JOIN public.orders o      ON o.org_id = cu.org_id AND o.customer_id = cu.id
            JOIN public.order_items i ON i.org_id = o.org_id AND i.order_id = o.id
           WHERE cu.org_id = $1 AND ${YEAR}
           GROUP BY cu.org_id, cu.id, cu.name, cu.city
           ORDER BY revenue DESC, customer LIMIT $3`,
    compare: {
      key: "customer",
      value: "revenue",
      flatSql: `SELECT customer_name AS customer, ${FLAT_AMOUNT} AS revenue
                  FROM staging.flat_sales
                 WHERE org_id = $1 AND product_name NOT LIKE '%;%' AND ${FLAT_YEAR}
                 GROUP BY customer_name ORDER BY revenue DESC, customer LIMIT $3`,
    },
  },
  revenue_by_category: {
    title: "Revenue by category",
    describes: "Revenue and units for each product category.",
    usesLimit: false,
    sql: `SELECT c.name AS category,
                 sum(i.quantity)::int AS units,
                 round(sum(i.quantity * i.unit_price), 2)::float8 AS revenue
            FROM public.order_items i
            JOIN public.orders o     ON o.org_id = i.org_id AND o.id = i.order_id
            JOIN public.products p   ON p.org_id = i.org_id AND p.id = i.product_id
            JOIN public.categories c ON c.org_id = p.org_id AND c.id = p.category_id
           WHERE i.org_id = $1 AND ${YEAR}
           GROUP BY c.org_id, c.id, c.name
           ORDER BY revenue DESC, category`,
    compare: {
      key: "category",
      value: "revenue",
      flatSql: `SELECT category, ${FLAT_AMOUNT} AS revenue
                  FROM staging.flat_sales
                 WHERE org_id = $1 AND product_name NOT LIKE '%;%' AND ${FLAT_YEAR}
                 GROUP BY category ORDER BY revenue DESC, category LIMIT 200`,
    },
  },
  revenue_by_city: {
    title: "Revenue by customer city",
    describes: "Revenue, customers and orders for each city where customers are based.",
    usesLimit: false,
    sql: `SELECT cu.city AS city,
                 count(DISTINCT cu.id)::int AS customers,
                 count(DISTINCT o.id)::int AS orders,
                 round(sum(i.quantity * i.unit_price), 2)::float8 AS revenue
            FROM public.customers cu
            JOIN public.orders o      ON o.org_id = cu.org_id AND o.customer_id = cu.id
            JOIN public.order_items i ON i.org_id = o.org_id AND i.order_id = o.id
           WHERE cu.org_id = $1 AND ${YEAR}
           GROUP BY cu.city ORDER BY revenue DESC, city`,
    compare: {
      key: "city",
      value: "revenue",
      flatSql: `SELECT customer_city AS city, ${FLAT_AMOUNT} AS revenue
                  FROM staging.flat_sales
                 WHERE org_id = $1 AND product_name NOT LIKE '%;%' AND ${FLAT_YEAR}
                 GROUP BY customer_city ORDER BY revenue DESC, city LIMIT 200`,
    },
  },
  average_order_value: {
    title: "Average order value by month",
    describes: "For each month, the number of orders and the average amount of an order.",
    usesLimit: false,
    sql: `WITH totals AS (
            SELECT o.id, o.order_date, sum(i.quantity * i.unit_price) AS total
              FROM public.orders o
              JOIN public.order_items i ON i.org_id = o.org_id AND i.order_id = o.id
             WHERE o.org_id = $1 AND ${YEAR}
             GROUP BY o.org_id, o.id, o.order_date)
          SELECT * FROM (
            SELECT to_char(date_trunc('month', order_date), 'YYYY-MM') AS month,
                   count(*)::int AS orders,
                   round(avg(total), 2)::float8 AS average_order_value
              FROM totals GROUP BY 1 ORDER BY 1 DESC LIMIT 24) recent
          ORDER BY month`,
  },
  orders_per_customer: {
    title: "Orders per customer",
    describes: "Customers ranked by how many orders they placed, with first and last order dates.",
    usesLimit: true,
    sql: `SELECT cu.name AS customer, cu.city AS city,
                 count(o.id)::int AS orders,
                 to_char(min(o.order_date), 'YYYY-MM-DD') AS first_order,
                 to_char(max(o.order_date), 'YYYY-MM-DD') AS last_order
            FROM public.customers cu
            JOIN public.orders o ON o.org_id = cu.org_id AND o.customer_id = cu.id
           WHERE cu.org_id = $1 AND ${YEAR}
           GROUP BY cu.org_id, cu.id, cu.name, cu.city
           ORDER BY orders DESC, customer LIMIT $3`,
  },
  new_customers_by_month: {
    title: "New customers by month",
    describes: "How many customers placed their very first order in each month.",
    usesLimit: false,
    sql: `WITH firsts AS (
            SELECT o.customer_id, min(o.order_date) AS first_date
              FROM public.orders o WHERE o.org_id = $1 GROUP BY o.org_id, o.customer_id)
          SELECT * FROM (
            SELECT to_char(date_trunc('month', first_date), 'YYYY-MM') AS month,
                   count(*)::int AS new_customers
              FROM firsts
             WHERE ($2::int IS NULL OR EXTRACT(YEAR FROM first_date)::int = $2::int)
             GROUP BY 1 ORDER BY 1 DESC LIMIT 24) recent
          ORDER BY month`,
  },
  slowest_products: {
    title: "Slowest-selling products",
    describes: "The products that sold the fewest units, including products with no sales at all.",
    usesLimit: true,
    sql: `SELECT p.name AS product, c.name AS category,
                 COALESCE(sum(sold.quantity), 0)::int AS units,
                 round(COALESCE(sum(sold.quantity * sold.unit_price), 0), 2)::float8 AS revenue
            FROM public.products p
            JOIN public.categories c ON c.org_id = p.org_id AND c.id = p.category_id
            LEFT JOIN (
              SELECT it.org_id, it.product_id, it.quantity, it.unit_price
                FROM public.order_items it
                JOIN public.orders o ON o.org_id = it.org_id AND o.id = it.order_id
               WHERE it.org_id = $1 AND ${YEAR}) sold
              ON sold.org_id = p.org_id AND sold.product_id = p.id
           WHERE p.org_id = $1
           GROUP BY p.org_id, p.id, p.name, c.name
           ORDER BY units, product LIMIT $3`,
  },
  repeat_customers: {
    title: "Repeat customers",
    describes: "How many customers ordered once, and how many came back (two or more orders).",
    usesLimit: false,
    sql: `WITH per AS (
            SELECT cu.id, count(o.id) AS n
              FROM public.customers cu
              LEFT JOIN public.orders o
                ON o.org_id = cu.org_id AND o.customer_id = cu.id AND ${YEAR}
             WHERE cu.org_id = $1
             GROUP BY cu.org_id, cu.id)
          SELECT count(*)::int AS customers,
                 count(*) FILTER (WHERE n >= 2)::int AS repeat_customers,
                 count(*) FILTER (WHERE n = 1)::int AS one_time_customers,
                 count(*) FILTER (WHERE n = 0)::int AS no_orders,
                 COALESCE(round(100.0 * count(*) FILTER (WHERE n >= 2)
                          / NULLIF(count(*) FILTER (WHERE n >= 1), 0), 1), 0)::float8 AS repeat_rate_percent
            FROM per`,
  },
} satisfies Record<string, Question>;

export type QuestionName = keyof typeof QUESTIONS;
export const QUESTION_NAMES = Object.keys(QUESTIONS) as [QuestionName, ...QuestionName[]];

// The comparable questions are the ones that have a flat version.
export const COMPARABLE = QUESTION_NAMES.filter((n) => "compare" in QUESTIONS[n]) as [QuestionName, ...QuestionName[]];

// $1 = company, $2 = year (or null), $3 = limit (only if the question uses it).
export function paramsFor(q: Question, orgId: string, year: number | undefined, limit: number): unknown[] {
  return q.usesLimit ? [orgId, year ?? null, limit] : [orgId, year ?? null];
}

// Statements that look for design anomalies in the flat spreadsheet. All start from $1 = company.
export const ANOMALY_SQL = {
  flatTotals: `SELECT ${FLAT_AMOUNT} AS clean_revenue,
                      count(*) FILTER (WHERE product_name LIKE '%;%')::int AS squeezed_rows
                 FROM staging.flat_sales
                WHERE org_id = $1 AND ${FLAT_YEAR}`,
  normalizedTotal: `SELECT round(COALESCE(sum(i.quantity * i.unit_price), 0), 2)::float8 AS revenue
                      FROM public.orders o
                      JOIN public.order_items i ON i.org_id = o.org_id AND i.order_id = o.id
                     WHERE o.org_id = $1 AND ${YEAR}`,
  squeezedRows: `SELECT order_ref, product_name FROM staging.flat_sales
                  WHERE org_id = $1 AND product_name LIKE '%;%' ORDER BY sheet_row LIMIT 10`,
  customersWithManyCities: `SELECT customer_email AS email,
                                   array_agg(DISTINCT customer_city ORDER BY customer_city) AS cities,
                                   count(*)::int AS rows
                              FROM staging.flat_sales WHERE org_id = $1
                             GROUP BY customer_email HAVING count(DISTINCT customer_city) > 1
                             ORDER BY customer_email LIMIT 20`,
  repetition: `SELECT (SELECT count(*)::int FROM staging.flat_sales WHERE org_id = $1) AS flat_rows,
                      (SELECT count(*)::int FROM public.customers   WHERE org_id = $1) AS customers,
                      (SELECT count(*)::int FROM public.products    WHERE org_id = $1) AS products`,
} as const;
