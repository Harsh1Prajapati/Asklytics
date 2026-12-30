import { describe, expect, it } from "vitest";

import type { DataRow, UploadedData } from "../types/data";
import { answerQuestion } from "./answer-engine";

function file(columns: string[], rows: unknown[][], currency?: string): UploadedData {
  const data = rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]])) as DataRow);
  return { fileName: "t.csv", uploadDate: new Date(), sheets: [{ name: "Sheet1", columns, rows: data, currency }] };
}

const statement = file(
  ["Year", "Revenue", "Expenses", "Other Income", "Net Profit"],
  [[2021, 1000, 700, 50, 210], [2022, 1200, 800, 60, 300], [2023, 1100, 900, 40, 150], [2024, 1500, 950, 80, 420]],
  "INR",
);
const orders = file(
  ["Month", "Region", "Product", "Qty", "Sales"],
  [["Jan", "North", "Laptop", 5, 5000], ["Jan", "South", "Mouse", 10, 250], ["Feb", "North", "Chair", 3, 540], ["Feb", "South", "Laptop", 2, 2000], ["Mar", "West", "Mouse", 7, 175]],
);
const pdf = file(
  ["year", "metric", "value", "raw", "currency"],
  [[2023, "revenue", 500, "", "USD"], [2023, "net_profit", 50, "", "USD"], [2024, "revenue", 800, "", "USD"], [2024, "net_profit", 120, "", "USD"]],
);

describe("yearly statement", () => {
  it.each([
    ["What was the revenue in 2023?", "Revenue in 2023 was ₹1,100."],
    ["Which year had the highest revenue?", "2024 had the highest revenue, ₹1,500."],
    ["lowest net profit", "2023 had the lowest net profit, ₹150."],
    ["total revenue", "Total revenue is ₹4,800."],
    ["total revenue for the last 2 years", "Total revenue for 2023 to 2024 is ₹2,600."],
    ["average expenses", "Average expenses is ₹837.5."],
    ["show revenue trend", "Revenue went from ₹1,000 in 2021 to ₹1,500 in 2024, up 50.0%."],
    ["revenue growth", "Revenue grew 36.36% in 2024 compared with 2023."],
    ["revenue growth in 2023", "Revenue fell 8.33% in 2023 compared with 2022."],
    ["profit in 2022", "Net Profit in 2022 was ₹300."],
    ["net profit margin in 2024", "Net profit margin in 2024 was 28%."],
    ["best margin", "2024 had the highest net profit margin, 28%."],
    ["what is roe", "Return on equity cannot be calculated from this file. It needs net profit and shareholders' equity."],
    ["cagr of revenue", "Revenue grew at a compound rate of 14.47% a year from 2021 to 2024."],
    ["forecast revenue", "If the trend so far continues, revenue in 2025 would be about ₹1,550."],
    ["total debt", "Total debt was not found in this file. It has Revenue, Expenses, Other Income and Net Profit."],
    ["revenue in 1999", "No rows match this question. Check the year or name you asked about."],
  ])("%s", (question, expected) => {
    expect(answerQuestion(question, statement).message).toBe(expected);
  });

  it("compares two metrics side by side", () => {
    const answer = answerQuestion("compare revenue and expenses", statement);
    expect(Object.keys(answer.table![0])).toEqual(["Year", "Revenue", "Expenses"]);
    expect(answer.visualizations![0].viz_type).toBe("multi_bar");
  });

  it("works out profit from revenue and expenses", () => {
    const answer = answerQuestion("profit in 2023", file(["Year", "Sales", "Costs"], [[2022, 10, 4], [2023, 20, 5]]));
    expect(answer.message).toBe("Net profit in 2023 was 15.");
    expect(answer.limitations![0]).toContain("Sales minus Costs");
  });

  it("offers help instead of random data", () => {
    const answer = answerQuestion("hello", statement);
    expect(answer.table).toBeUndefined();
    expect(answer.message).toContain("Revenue, Expenses");
    expect(answer.suggestions!.length).toBeGreaterThan(2);
  });
});

describe("list of orders", () => {
  it.each([
    ["total sales", "Total sales is 7,965."],
    ["sales by region", "Sales is highest for North (5,540, 70% of the total) and lowest for West (175)."],
    ["which product has the highest sales", "Laptop had the highest sales, 7,000."],
    ["top 2 products by sales", "The highest 2 by sales are Laptop (7,000) and Chair (540)."],
    ["lowest sales region", "West had the lowest sales, 175."],
    ["sales in January", "Total sales for Jan is 5,250."],
    ["sales for laptops", "Total sales for Laptop is 7,000."],
    ["average sales", "Average sales is 1,593."],
    ["sales trend", "Sales went from 5,250 in Jan to 175 in Mar, down 96.7%."],
    ["total qty", "Total qty is 27."],
    ["how many products", "There are 3 different values of product."],
    ["how many rows", "There are 5 rows."],
    ["compare North and South", "Sales is highest for North (5,540) and lowest for South (2,250)."],
  ])("%s", (question, expected) => {
    expect(answerQuestion(question, orders).message).toBe(expected);
  });
});

describe("figures read from a PDF", () => {
  it.each([
    ["net profit in 2024", "Net profit in 2024 was $120."],
    ["net margin trend", "Net profit margin went from 10% in 2023 to 15% in 2024."],
  ])("%s", (question, expected) => {
    expect(answerQuestion(question, pdf).message).toBe(expected);
  });
});
