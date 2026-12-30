/** Made-up data, so anyone can try the app without a file or an account. The same numbers every time. */

import type { DataRow, UploadedData } from "../types/data";

export type SampleKey = "orders" | "company";

const file = (fileName: string, name: string, columns: string[], values: Array<Array<string | number>>): UploadedData => ({
  fileName,
  uploadDate: new Date(),
  sheets: [{ name, columns, currency: "INR", rows: values.map((row) => Object.fromEntries(columns.map((c, i) => [c, row[i]])) as DataRow) }],
});

/** A small, repeatable random number generator (mulberry32). */
function randomizer(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PRODUCTS: Array<[string, string, number, number]> = [
  ["Laptop", "Electronics", 52000, 0.14], ["Phone", "Electronics", 21000, 0.12], ["Headphones", "Electronics", 2600, 0.3],
  ["Office Chair", "Furniture", 7400, 0.28], ["Study Desk", "Furniture", 11500, 0.24], ["Bookshelf", "Furniture", 5200, 0.26],
  ["Backpack", "Accessories", 1500, 0.38], ["Water Bottle", "Accessories", 450, 0.42],
];
const WEIGHT = [0.12, 0.17, 0.16, 0.11, 0.07, 0.07, 0.16, 0.14];
const REGIONS: Array<[string, number, string[]]> = [
  ["West", 0.36, ["Mumbai", "Pune", "Ahmedabad"]], ["South", 0.28, ["Bengaluru", "Chennai", "Hyderabad"]],
  ["North", 0.24, ["Delhi", "Jaipur", "Lucknow"]], ["East", 0.12, ["Kolkata", "Patna"]],
];
const SEASON = [0.86, 0.82, 0.95, 0.92, 0.96, 0.98, 1.0, 1.05, 1.06, 1.42, 1.3, 1.06];
const FIRST = ["Aarav", "Diya", "Kabir", "Meera", "Rohan", "Sara", "Vikram", "Naina", "Arjun", "Isha", "Dev", "Tara", "Imran", "Zoya", "Neel", "Riya"];
const LAST = ["Shah", "Iyer", "Khan", "Das", "Rao", "Gill"];

function orders(): UploadedData {
  const next = randomizer(20260101);
  const pick = (weights: number[]) => {
    let at = next() * weights.reduce((a, b) => a + b, 0);
    return Math.max(0, weights.findIndex((w) => (at -= w) < 0));
  };
  const rows: Array<Array<string | number>> = [];
  for (let month = 0; month < 24; month++) {
    const [year, m] = [2024 + Math.floor(month / 12), month % 12];
    const days = new Date(year, m + 1, 0).getDate();
    const count = Math.round(88 * SEASON[m] * 1.013 ** month);
    const list: Array<Array<string | number>> = [];
    for (let i = 0; i < count; i++) {
      const [region, , cities] = REGIONS[pick(REGIONS.map((r) => r[1]))];
      const p = pick(WEIGHT);
      // The story in the data: most orders from the West are missing in August 2025.
      if (month === 19 && region === "West" && next() < 0.85) continue;
      const [product, category, price, margin] = PRODUCTS[p];
      const quantity = price > 10000 ? 1 + Math.floor(next() * 2) : 1 + Math.floor(next() * 5);
      const discount = [0, 0, 5, 10, 15][Math.floor(next() * 5)] + (m === 9 || m === 10 ? 5 : 0);
      const unit = Math.round((price * (0.94 + next() * 0.12)) / 10) * 10;
      const sales = Math.round(unit * quantity * (1 - discount / 100));
      const day = String(1 + Math.floor(next() * days)).padStart(2, "0");
      list.push([
        `${year}-${String(m + 1).padStart(2, "0")}-${day}`, region, cities[Math.floor(next() * cities.length)], next() < 0.42 + month * 0.008 ? "Online" : "Store",
        `${FIRST[Math.floor(next() ** 1.6 * 16)]} ${LAST[Math.floor(next() * 6)]}`, category, product, quantity, unit, discount, sales, Math.round(sales * (margin - discount / 140)),
      ]);
    }
    rows.push(...list.sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  }
  return file("sample-orders.csv", "Orders",
    ["Order ID", "Date", "Region", "City", "Channel", "Customer", "Category", "Product", "Quantity", "Unit Price", "Discount %", "Sales", "Profit"],
    rows.map((r, i) => [`ORD-${1001 + i}`, ...r]));
}

const company = () => file("sample-company.csv", "Sample company",
  ["Year", "Revenue", "Cost of Goods Sold", "Expenses", "Net Profit", "Total Assets", "Equity", "Total Debt"], [
    [2020, 1820000, 1010000, 1530000, 214000, 2100000, 1150000, 520000],
    [2021, 2140000, 1165000, 1760000, 281000, 2380000, 1330000, 540000],
    [2022, 2090000, 1190000, 1795000, 218000, 2450000, 1410000, 610000],
    [2023, 2560000, 1370000, 2085000, 352000, 2790000, 1640000, 580000],
    [2024, 3010000, 1590000, 2410000, 446000, 3220000, 1950000, 560000],
    [2025, 3480000, 1805000, 2742000, 551000, 3710000, 2340000, 530000],
  ]);

export const SAMPLES: Array<{ key: SampleKey; title: string; about: string }> = [
  { key: "orders", title: "Two years of orders", about: "2,500 orders with dates, regions, products and customers" },
  { key: "company", title: "Company accounts", about: "Six years of revenue, costs, profit and debt" },
];

export const sampleData = (key: SampleKey = "orders"): UploadedData => (key === "orders" ? orders() : company());
