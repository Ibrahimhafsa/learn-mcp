// A year (2025) of made-up Stockroom customer sales, written the way a messy
// spreadsheet would hold them: one row per order line, with the customer's and
// the product's details repeated on every row. The same numbers come out every
// time (a seeded random generator), so tests can check exact totals.
//
// The mess is on purpose, so there is something to fix:
//   * Ali Traders moved from Lahore to Faisalabad in July, but the old rows were
//     never updated: one customer, two cities.
//   * Four orders squeeze several products into ONE row ("a; b; c").
//   * Zeenat Stores placed exactly one order, for the only sale of Hing Powder:
//     delete that one row and both the customer and the product vanish.

export interface FlatRow {
  sheetRow: number;
  orderRef: string;
  orderDate: string; // YYYY-MM-DD
  customerName: string;
  customerEmail: string;
  customerCity: string;
  productName: string; // "a; b" when several products share a cell
  category: string;
  unitPrice: string;
  quantity: string;
}

// [name, email, city]
const CUSTOMERS: [string, string, string][] = [
  ["Karachi Foods Pvt Ltd", "orders@karachifoods.pk", "Karachi"],
  ["Ali Traders", "ali@alitraders.pk", "Lahore"], // moves to Faisalabad on 2025-07-01
  ["Quetta Dry Fruits", "buy@quettadryfruits.pk", "Quetta"],
  ["Lahore Mart", "procurement@lahoremart.pk", "Lahore"],
  ["Islamabad Fresh Store", "hello@isbfresh.pk", "Islamabad"],
  ["Peshawar Bazaar", "orders@peshawarbazaar.pk", "Peshawar"],
  ["Multan General Store", "mgs@multangeneral.pk", "Multan"],
  ["Sialkot Supplies", "info@sialkotsupplies.pk", "Sialkot"],
  ["Hyderabad Kiryana", "kiryana@hydkiryana.pk", "Hyderabad"],
  ["Faisalabad Wholesale", "sales@fsdwholesale.pk", "Faisalabad"],
  ["Gujranwala Grocers", "gg@gujgrocers.pk", "Gujranwala"],
  ["Bahawalpur Traders", "bt@bwptraders.pk", "Bahawalpur"],
  ["Rawalpindi Cash & Carry", "rcc@rwpcashcarry.pk", "Rawalpindi"],
  ["Sukkur Mini Mart", "minimart@sukkur.pk", "Sukkur"],
  ["Abbottabad Hill Store", "hill@abbottabadstore.pk", "Abbottabad"],
  ["Karachi Corner Shop", "corner@khicorner.pk", "Karachi"],
  ["Lahore Sweets & Bakers", "orders@lahoresweets.pk", "Lahore"],
  ["Gwadar Provisions", "gwadar@provisions.pk", "Gwadar"],
  ["Mardan Mart", "mardan@mart.pk", "Mardan"],
  ["Sargodha Superstore", "sss@sargodha.pk", "Sargodha"],
  ["Larkana Traders", "larkana@traders.pk", "Larkana"],
  ["Murree Mountain Mart", "murree@mmmart.pk", "Murree"],
  ["Okara Dairy & Dry", "okara@dairydry.pk", "Okara"],
];
const ZEENAT: [string, string, string] = ["Zeenat Stores", "zeenat@zeenatstores.pk", "Quetta"];

// [name, category, price in rupees]
const PRODUCTS: [string, string, number][] = [
  ["Almonds 1kg", "Dry Fruits", 3200], // +10% from 2025-07-01
  ["Cashews 500g", "Dry Fruits", 2400],
  ["Walnut Kernels 1kg", "Dry Fruits", 2800],
  ["Pistachios 500g", "Dry Fruits", 3000],
  ["Raisins 1kg", "Dry Fruits", 900],
  ["Basmati Rice 5kg", "Grains & Pulses", 1650],
  ["Chana Dal 2kg", "Grains & Pulses", 520],
  ["Masoor Dal 2kg", "Grains & Pulses", 480],
  ["Wheat Flour 10kg", "Grains & Pulses", 1450], // +10% from 2025-07-01
  ["Black Tea 900g", "Beverages", 1350], // +10% from 2025-07-01
  ["Green Tea 100 bags", "Beverages", 780],
  ["Instant Coffee 200g", "Beverages", 1250],
  ["Salted Peanuts 400g", "Snacks", 340],
  ["Chickpea Chips 150g", "Snacks", 120],
  ["Dish Soap 1L", "Household", 380],
  ["Laundry Powder 2kg", "Household", 850],
  ["Red Chilli Powder 500g", "Spices", 620],
  ["Turmeric Powder 500g", "Spices", 540],
  ["Garam Masala 200g", "Spices", 450],
];
const HING: [string, string, number] = ["Hing Powder 100g", "Spices", 700]; // sold exactly once
const PRICE_RISE = new Set(["Almonds 1kg", "Wheat Flour 10kg", "Black Tea 900g"]);
const RISE_FROM = "2025-07-01";

// A small, repeatable random number generator (mulberry32).
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Line { name: string; category: string; price: number; qty: number }
interface Order { date: string; customer: [string, string, string]; lines: Line[] }

const day = (n: number) => new Date(Date.UTC(2025, 0, 1 + n)).toISOString().slice(0, 10);
const priceOn = (p: [string, string, number], date: string) =>
  PRICE_RISE.has(p[0]) && date >= RISE_FROM ? Math.round(p[2] * 1.1) : p[2];

export function generateSampleSales(): FlatRow[] {
  const rnd = random(2025);
  const pick = (n: number) => Math.floor(rnd() * n);

  const orders: Order[] = [];
  for (let i = 0; i < 260; i++) {
    const date = day(pick(365));
    const base = CUSTOMERS[pick(CUSTOMERS.length)]!;
    // The spreadsheet kept Ali's old city on old rows and never changed them.
    const customer: [string, string, string] =
      base[1] === "ali@alitraders.pk" && date >= RISE_FROM ? [base[0], base[1], "Faisalabad"] : base;
    const wanted = 1 + pick(4);
    const chosen = new Set<number>();
    while (chosen.size < wanted) chosen.add(pick(PRODUCTS.length));
    const lines = [...chosen].map((index) => {
      const p = PRODUCTS[index]!;
      return { name: p[0], category: p[1], price: priceOn(p, date), qty: 1 + pick(24) };
    });
    orders.push({ date, customer, lines });
  }
  // Ali must appear on both sides of the move, whatever the dice said.
  orders[0] = { ...orders[0]!, date: day(10), customer: CUSTOMERS[1]! };
  orders[1] = { ...orders[1]!, date: day(300), customer: [CUSTOMERS[1]![0], CUSTOMERS[1]![1], "Faisalabad"] };
  orders.push({
    date: "2025-11-18",
    customer: ZEENAT,
    lines: [{ name: HING[0], category: HING[1], price: HING[2], qty: 12 }],
  });
  orders.sort((a, b) => a.date.localeCompare(b.date));

  // Four orders with several lines get typed into a single row.
  const multi = orders.filter((o) => o.lines.length >= 2);
  const sloppy = new Set([multi[2], multi[25], multi[60], multi[110]]);

  const rows: FlatRow[] = [];
  orders.forEach((order, i) => {
    const orderRef = `SO-2025-${String(i + 1).padStart(4, "0")}`;
    const base = { orderRef, orderDate: order.date, customerName: order.customer[0], customerEmail: order.customer[1], customerCity: order.customer[2] };
    if (sloppy.has(order)) {
      rows.push({
        ...base,
        sheetRow: rows.length + 1,
        productName: order.lines.map((l) => l.name).join("; "),
        category: order.lines.map((l) => l.category).join("; "),
        unitPrice: order.lines.map((l) => l.price.toFixed(2)).join("; "),
        quantity: order.lines.map((l) => String(l.qty)).join("; "),
      });
      return;
    }
    for (const l of order.lines) {
      rows.push({
        ...base,
        sheetRow: rows.length + 1,
        productName: l.name,
        category: l.category,
        unitPrice: l.price.toFixed(2),
        quantity: String(l.qty),
      });
    }
  });
  return rows;
}

// What the data should add up to, worked out in plain JavaScript (not SQL), so a
// test can check the database against an independent answer.
export function expectedFromSample(rows: FlatRow[]) {
  const lines = rows.flatMap((r) => {
    const split = (s: string) => s.split(";").map((x) => x.trim());
    const names = split(r.productName);
    const prices = split(r.unitPrice);
    const qtys = split(r.quantity);
    return names.map((name, i) => ({ orderRef: r.orderRef, date: r.orderDate, name, price: Number(prices[i]), qty: Number(qtys[i]) }));
  });
  const revenue = lines.reduce((sum, l) => sum + l.price * l.qty, 0);
  return {
    flatRows: rows.length,
    lines: lines.length,
    orders: new Set(rows.map((r) => r.orderRef)).size,
    customers: new Set(rows.map((r) => r.customerEmail)).size,
    products: new Set(lines.map((l) => l.name)).size,
    revenue: Math.round(revenue * 100) / 100,
    multiProductRows: rows.filter((r) => r.productName.includes(";")).length,
  };
}
