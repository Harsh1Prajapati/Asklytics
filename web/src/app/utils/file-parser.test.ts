import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";

import { parseFile } from "./file-parser";

const csv = (text: string) => parseFile(new File([text], "data.csv", { type: "text/csv" }));

describe("parseFile", () => {
  it("reads Indian amounts, negatives and percentages", async () => {
    const result = await csv('Year,Revenue,Net Profit,Margin\n2023,"₹1,20,000",(300),12%\n2024,"₹2,00,000",450,15%\n');
    expect(result.success).toBe(true);
    expect(result.sheets[0].rows[0]).toMatchObject({ Year: 2023, Revenue: 120000, "Net Profit": -300, Margin: 12 });
    expect(result.sheets[0].currency).toBe("INR");
  });

  it("accepts a file with only two columns", async () => {
    const result = await csv("Month,Sales\nJan,500\nFeb,700\n");
    expect(result.success).toBe(true);
    expect(result.sheets[0].rows).toHaveLength(2);
  });

  it("reads an Excel sheet that starts with a title row", async () => {
    const sheet = XLSX.utils.aoa_to_sheet([["Acme Ltd"], [], ["Year", "Revenue"], [2023, 100], [2024, 150]]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "P&L");
    const bytes = XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const result = await parseFile(new File([bytes], "book.xlsx"));
    expect(result.sheets[0]).toMatchObject({ name: "P&L", columns: ["Year", "Revenue"], rows: [{ Year: 2023, Revenue: 100 }, { Year: 2024, Revenue: 150 }] });
  });

  it("reads tables that are not about money", async () => {
    expect((await csv("Name,Age\nRavi,30\n")).sheets[0].rows).toEqual([{ Name: "Ravi", Age: 30 }]);
  });

  it("explains a file without a table", async () => {
    expect((await csv("just some text\nand more\n")).error).toContain("No table");
  });
});
