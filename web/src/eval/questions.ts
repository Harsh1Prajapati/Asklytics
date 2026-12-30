/**
 * Questions with answers worked out separately from the engine, straight from the rows.
 * "npm run eval" prints the score. A change that makes the engine worse fails the tests.
 */

import type { UploadedData } from "../app/types/data";
import { sampleData } from "../app/utils/samples";

type R = Record<string, string | number>;
export interface Case {
  topic: string;
  ask: string;
  /** Asked just before, for follow-up questions. */
  after?: string;
  data: UploadedData;
  /** The main figure, if there is one. */
  value?: number;
  /** Words or names the sentence must contain. */
  says?: string[];
}

const orders = sampleData("orders");
const company = sampleData("company");
/** A messy staff list: mixed spellings, day-first dates and empty cells. */
const staff: UploadedData = {
  fileName: "staff.csv", uploadDate: new Date(0),
  sheets: [{ name: "Staff", currency: "INR", columns: ["Emp ID", "Employee Name", "Dept", "Location", "Joining Date", "Annual Salary", "Rating"], rows: [
    ["E1", "Asha Nair", "Engineering", "Pune", "15/01/2019", 1450000, 4.5], ["E2", "Bilal Shaikh", "engineering ", "Mumbai", "03/02/2020", 1280000, 4.1],
    ["E3", "Chitra Rao", "Finance", "Mumbai", "21/06/2018", 1120000, 3.8], ["E4", "Dev Malhotra", "Sales", "Delhi", "09/09/2021", 860000, 3.6],
    ["E5", "Elena Dsouza", "Sales", "Mumbai", "30/11/2022", 910000, 4.4], ["E6", "Farhan Ali", "ENGINEERING", "Pune", "12/03/2023", 1050000, ""],
    ["E7", "Gita Menon", "HR", "Delhi", "25/07/2020", 780000, 4.0], ["E8", "Harish Patil", "Finance", "Pune", "17/04/2017", 1390000, 4.2],
    ["E9", "Indu Verma", "Sales", "Delhi", "05/05/2024", 740000, 3.2], ["E10", "Jay Mehta", "HR", "Mumbai", "28/10/2019", 820000, 3.9],
  ].map(([a, b, c, d, e, f, g]) => ({ "Emp ID": a, "Employee Name": b, Dept: c, Location: d, "Joining Date": e, "Annual Salary": f, Rating: g }) as R) }],
};

const O = orders.sheets[0].rows as R[];
const C = company.sheets[0].rows as R[];
const S = staff.sheets[0].rows as R[];
const sum = (rows: R[], c: string) => rows.reduce((s, r) => s + (Number(r[c]) || 0), 0);
const when = (from: string, to = from) => (r: R) => String(r.Date) >= from && String(r.Date) < `${to}~`;
const is = (c: string, ...v: string[]) => (r: R) => v.includes(String(r[c]));
const by = (rows: R[], key: string | ((r: R) => string), c: string, how: "sum" | "avg" | "count" = "sum") => {
  const g = new Map<string, R[]>();
  for (const r of rows) {
    const k = typeof key === "string" ? String(r[key]) : key(r);
    g.set(k, [...(g.get(k) ?? []), r]);
  }
  return [...g].map(([k, v]) => ({ k, v: how === "count" ? v.length : how === "avg" ? sum(v, c) / v.length : sum(v, c) })).sort((a, b) => b.v - a.v);
};
const uniq = (rows: R[], c: string) => new Set(rows.map((r) => r[c])).size;
const month = (r: R) => String(r.Date).slice(0, 7);
const pct = (a: number, b: number) => (100 * (a - b)) / b;
const y24 = O.filter(when("2024"));
const y25 = O.filter(when("2025"));
const middle = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2; };
const year = (y: number) => C.find((r) => r.Year === y)!;
const net = (r: R) => (100 * Number(r["Net Profit"])) / Number(r.Revenue);
const region = by(O, "Region", "Sales");
const product = by(O, "Product", "Sales");
const months = by(O, month, "Sales");

const c = (topic: string, data: UploadedData, list: Array<[string, number | undefined, string[]?, string?]>): Case[] =>
  list.map(([ask, value, says, after]) => ({ topic, data, ask, value, says, after }));

export const CASES: Case[] = [
  ...c("Totals and averages", orders, [
    ["What are the total sales?", sum(O, "Sales")], ["total profit", sum(O, "Profit")], ["How much did we sell in all?", sum(O, "Sales")],
    ["average sales", sum(O, "Sales") / O.length], ["average discount", sum(O, "Discount %") / O.length], ["median sales", middle(O.map((r) => Number(r.Sales)))],
    ["How many orders are there?", O.length], ["number of customers", uniq(O, "Customer")], ["how many different products do we sell", uniq(O, "Product")],
    ["total units sold", sum(O, "Quantity")], ["average order value", sum(O, "Sales") / O.length], ["what is our turnover", sum(O, "Sales")],
    ["profit margin", (100 * sum(O, "Profit")) / sum(O, "Sales")],
  ]),
  ...c("Filters", orders, [
    ["sales in the west", sum(O.filter(is("Region", "West")), "Sales")], ["sales of laptops", sum(O.filter(is("Product", "Laptop")), "Sales")],
    ["online sales", sum(O.filter(is("Channel", "Online")), "Sales")], ["profit from furniture in Delhi", sum(O.filter((r) => r.Category === "Furniture" && r.City === "Delhi"), "Profit")],
    ["sales excluding electronics", sum(O.filter((r) => r.Category !== "Electronics"), "Sales")], ["sales in Mumbai and Pune", sum(O.filter(is("City", "Mumbai", "Pune")), "Sales")],
    ["how many orders above 50000", O.filter((r) => Number(r.Sales) > 50000).length], ["orders with sales over 1 lakh", O.filter((r) => Number(r.Sales) > 100000).length],
    ["how many orders had a discount of at least 15", O.filter((r) => Number(r["Discount %"]) >= 15).length], ["show orders between 90000 and 100000", O.filter((r) => Number(r.Sales) >= 90000 && Number(r.Sales) <= 100000).length],
    ["average discount for phones", sum(O.filter(is("Product", "Phone")), "Discount %") / O.filter(is("Product", "Phone")).length],
    ["how many phones were sold in 2024", sum(y24.filter(is("Product", "Phone")), "Quantity")], ["store sales without the north", sum(O.filter((r) => r.Channel === "Store" && r.Region !== "North"), "Sales")],
  ]),
  ...c("Dates", orders, [
    ["sales in 2025", sum(y25, "Sales")], ["sales in March 2024", sum(O.filter(when("2024-03")), "Sales")], ["sales in Q2 2025", sum(O.filter(when("2025-04", "2025-06")), "Sales")],
    ["profit in the first half of 2024", sum(O.filter(when("2024-01", "2024-06")), "Profit")], ["sales in the last 3 months", sum(O.filter(when("2025-10", "2025-12")), "Sales")],
    ["sales since October 2025", sum(O.filter(when("2025-10", "2025-12")), "Sales")], ["sales before march 2024", sum(O.filter(when("2024-01", "2024-02")), "Sales")],
    ["sales from Jan 2025 to Mar 2025", sum(O.filter(when("2025-01", "2025-03")), "Sales")], ["orders in december", O.filter(when("2025-12")).length],
    ["sales in FY 2024-25", sum(O.filter(when("2024-04", "2025-03")), "Sales")], ["last year sales", sum(y25, "Sales")], ["sales on weekends", sum(O.filter((r) => [0, 6].includes(new Date(`${r.Date}T00:00:00Z`).getUTCDay())), "Sales")],
    ["sales on 15 march 2025", sum(O.filter(when("2025-03-15")), "Sales")],
  ]),
  ...c("Groups and rankings", orders, [
    ["Which region has the highest sales?", region[0].v, [region[0].k]], ["sales by category", by(O, "Category", "Sales")[0].v, [by(O, "Category", "Sales")[0].k]],
    ["top 3 products by profit", by(O, "Product", "Profit")[0].v, by(O, "Product", "Profit").slice(0, 3).map((x) => x.k)], ["bottom 2 cities by sales", by(O, "City", "Sales").pop()!.v, by(O, "City", "Sales").slice(-2).map((x) => x.k)],
    ["worst performing region", region[3].v, [region[3].k]], ["best month for sales", months[0].v], ["which customer placed the most orders", by(O, "Customer", "Sales", "count")[0].v, [by(O, "Customer", "Sales", "count")[0].k]],
    ["second highest product by sales", product[1].v, [product[1].k]], ["who spent the most", by(O, "Customer", "Sales")[0].v, [by(O, "Customer", "Sales")[0].k]],
    ["what is the most expensive product", by(O, "Product", "Unit Price", "avg")[0].v, ["Laptop"]], ["average sales by channel", by(O, "Channel", "Sales", "avg")[0].v, [by(O, "Channel", "Sales", "avg")[0].k]],
    ["which city sold the most laptops in 2025", undefined, [by(y25.filter(is("Product", "Laptop")), "City", "Quantity")[0].k]], ["region wise profit", by(O, "Region", "Profit")[0].v, [by(O, "Region", "Profit")[0].k]],
    ["what was the largest order", Math.max(...O.map((r) => Number(r.Sales)))], ["customers with more than 40 orders", undefined, [by(O, "Customer", "Sales", "count")[0].k]],
  ]),
  ...c("Change and comparison", orders, [
    ["sales growth in 2025", pct(sum(y25, "Sales"), sum(y24, "Sales"))], ["compare 2024 and 2025 sales", pct(sum(y25, "Sales"), sum(y24, "Sales"))], ["how did profit change from 2024 to 2025", pct(sum(y25, "Profit"), sum(y24, "Profit"))],
    ["Q3 2025 vs Q3 2024 sales", pct(sum(O.filter(when("2025-07", "2025-09")), "Sales"), sum(O.filter(when("2024-07", "2024-09")), "Sales"))], ["online vs store", by(O, "Channel", "Sales")[0].v, [by(O, "Channel", "Sales")[0].k]],
    ["which product grew the most", Math.max(...product.map(({ k }) => pct(sum(y25.filter(is("Product", k)), "Sales"), sum(y24.filter(is("Product", k)), "Sales"))))],
    ["what percentage of sales comes from the south", (100 * sum(O.filter(is("Region", "South")), "Sales")) / sum(O, "Sales")], ["this month vs last month sales", pct(sum(O.filter(when("2025-12")), "Sales"), sum(O.filter(when("2025-11")), "Sales"))],
    ["Why did sales fall in August 2025?", sum(O.filter(when("2025-08")), "Sales") - sum(O.filter(when("2025-07")), "Sales"), ["West"]], ["how many customers make up 80% of sales", (() => { let t = 0; return by(O, "Customer", "Sales").findIndex((x) => (t += x.v) >= 0.8 * sum(O, "Sales")) + 1; })()],
    ["is there a relationship between discount and profit", undefined, ["negative"]],
  ]),
  ...c("Spelling and Hinglish", orders, [
    ["totl reveneu", sum(O, "Sales")], ["sales by reigon", region[0].v, [region[0].k]], ["sles in mumbay", sum(O.filter(is("City", "Mumbai")), "Sales")], ["highst selling prodct", product[0].v, [product[0].k]], ["laptp sales in febuary 2025", sum(O.filter((r) => r.Product === "Laptop" && when("2025-02")(r)), "Sales")],
    ["sabse zyada bikri kis region mein hui", region[0].v, [region[0].k]], ["2025 mein kitna profit hua", sum(y25, "Profit")], ["kitne orders hue", O.length], ["mahine ke hisab se sales dikhao", undefined, ["Jan 2024"]], ["august 2025 me sales kyun giri", undefined, ["West"]],
  ]),
  ...c("Follow-up questions", orders, [
    ["and in the north?", sum(O.filter(is("Region", "North")), "Sales"), undefined, "total sales"], ["what about 2024?", sum(y24, "Profit"), undefined, "profit in 2025"], ["by region", by(y25, "Region", "Sales")[0].v, [by(y25, "Region", "Sales")[0].k], "sales in 2025"],
    ["only online", sum(O.filter((r) => r.Region === "West" && r.Channel === "Online"), "Sales"), undefined, "sales in the west"], ["now show the bottom 3", undefined, product.slice(-3).map((x) => x.k), "top 3 products by sales"],
  ]),
  ...c("Company accounts", company, [
    ["What was the net profit in 2024?", 446000], ["revenue in 2022", 2090000], ["which year had the highest revenue", 3480000, ["2025"]], ["total revenue", sum(C, "Revenue")], ["average expenses", sum(C, "Expenses") / 6],
    ["net profit margin in 2023", net(year(2023))], ["return on equity in 2025", (100 * 551000) / 2340000], ["debt to equity in 2021", 540000 / 1330000], ["gross margin in 2020", (100 * (1820000 - 1010000)) / 1820000], ["roa 2024", (100 * 446000) / 3220000],
    ["revenue growth in 2022", pct(2090000, 2140000)], ["cagr of revenue", 100 * ((3480000 / 1820000) ** (1 / 5) - 1)], ["how much debt do we have", 530000], ["best margin", net(year(2025)), ["2025"]], ["total revenue for the last 2 years", 3010000 + 3480000],
    ["what is the current ratio", undefined, ["current liabilities"]], ["revenue in 1999", undefined, ["no data"]], ["operating margin in 2024", (100 * (3010000 - 2410000)) / 3010000], ["asset turnover in 2025", 3480000 / 3710000],
    ["year with the lowest net profit", 214000, ["2020"]], ["show revenue trend", undefined, ["2020", "2025", "91.2%"]],
  ]),
  ...c("Messy staff list", staff, [
    ["how many employees are there", 10], ["average salary", sum(S, "Annual Salary") / 10], ["average salary by department", (1450000 + 1280000 + 1050000) / 3, ["Engineering"]], ["how many people work in engineering", 3], ["who has the highest salary", 1450000, ["Asha Nair"]],
    ["average rating", (4.5 + 4.1 + 3.8 + 3.6 + 4.4 + 4 + 4.2 + 3.2 + 3.9) / 9], ["employees in mumbai", 4], ["who earns more than 13 lakh", undefined, ["Asha Nair", "Harish Patil"]], ["employees who joined after 2020", 4], ["total salary in pune", 1450000 + 1050000 + 1390000],
    ["lowest rated employee", 3.2, ["Indu Verma"]], ["how many empty values are there", undefined, ["Rating"]],
  ]),
  ...c("Second set", orders, [
    ["Can you tell me our total revenue for the year 2024?", sum(y24, "Sales")], ["List the five best customers", by(O, "Customer", "Sales")[0].v, by(O, "Customer", "Sales").slice(0, 5).map((x) => x.k)],
    ["Which category makes the least profit?", by(O, "Category", "Profit")[2].v, [by(O, "Category", "Profit")[2].k]], ["How many backpacks did we sell online?", sum(O.filter((r) => r.Product === "Backpack" && r.Channel === "Online"), "Quantity")],
    ["What's the avg order value for online vs store?", by(O, "Channel", "Sales", "avg")[0].v, [by(O, "Channel", "Sales", "avg")[0].k]], ["Which month in 2024 was the slowest?", by(y24, month, "Sales").pop()!.v],
    ["did profit increase in 2025?", pct(sum(y25, "Profit"), sum(y24, "Profit")), ["grew"]], ["what share of profit does electronics bring in?", (100 * sum(O.filter(is("Category", "Electronics")), "Profit")) / sum(O, "Profit")],
    ["give me orders from Pune above 80000 in 2025", y25.filter((r) => r.City === "Pune" && Number(r.Sales) > 80000).length], ["highest profit day", by(O, (r) => String(r.Date), "Profit")[0].v],
    ["days with sales over 3 lakh", undefined, [`${by(O, (r) => String(r.Date), "Sales").filter((x) => x.v > 300000).length} dates`]], ["which city has the most customers", undefined, ["highest number of customers"]],
    ["is online growing faster than store", pct(sum(y25.filter(is("Channel", "Online")), "Sales"), sum(y24.filter(is("Channel", "Online")), "Sales")), ["Online"]], ["minimum order value", Math.min(...O.map((r) => Number(r.Sales)))],
    ["how many cities do we sell in", uniq(O, "City")], ["sale kitna hua west mein 2025", sum(y25.filter(is("Region", "West")), "Sales")], ["what is the weather today", undefined, ["could not connect"]],
  ]),
  ...c("Second set", company, [
    ["How profitable were we in 2025?", 551000], ["what's our leverage", 530000 / 2340000], ["did expenses grow faster than revenue", pct(3480000, 3010000), ["Revenue grew faster"]], ["net profit as a percentage of revenue in 2022", net(year(2022))],
    ["how much equity do we have", 2340000], ["when was profit highest", 551000, ["2025"]], ["average net profit over the last 3 years", (352000 + 446000 + 551000) / 3], ["revenue minus expenses in 2024", 600000],
  ]),
];
