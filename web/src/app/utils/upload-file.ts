import { ingestStatement } from "@/lib/api";
import { getToken } from "@/lib/auth";
import type { UploadedData } from "../types/data";
import { parseFile } from "./file-parser";

export const ACCEPTED_FILES = ".csv,.xlsx,.xls,.json,.pdf,.png,.jpg,.jpeg";

/** CSV, Excel and JSON stay in the browser. PDFs and images are read by the server. */
export async function loadFile(file: File): Promise<UploadedData> {
  const name = file.name.toLowerCase();
  const isPdf = name.endsWith(".pdf");
  if (!isPdf && !/\.(png|jpe?g)$/.test(name)) {
    const result = await parseFile(file);
    if (!result.success) throw new Error(result.error ?? "The file could not be read.");
    return { fileName: file.name, sheets: result.sheets, uploadDate: new Date() };
  }

  const token = getToken();
  if (!token) throw new Error("Please log in to upload PDFs and images. CSV, Excel and JSON work without an account.");
  const company = file.name.replace(/\.[^.]+$/, "");
  const { rows, currency } = await ingestStatement(isPdf ? "pdf" : "image", company, file, token);
  return {
    fileName: file.name,
    uploadDate: new Date(),
    onServer: true,
    sheets: [
      {
        name: "Figures found",
        columns: ["year", "metric", "value", "raw", "page"],
        rows: rows.map((row) => ({ ...row })),
        currency,
      },
    ],
  };
}

/** A made-up company, so anyone can try the app without a file or an account. */
export function sampleData(): UploadedData {
  const columns = ["Year", "Revenue", "Cost of Goods Sold", "Expenses", "Net Profit", "Total Assets", "Equity", "Total Debt"];
  const values = [
    [2020, 1820000, 1010000, 1530000, 214000, 2100000, 1150000, 520000],
    [2021, 2140000, 1165000, 1760000, 281000, 2380000, 1330000, 540000],
    [2022, 2090000, 1190000, 1795000, 218000, 2450000, 1410000, 610000],
    [2023, 2560000, 1370000, 2085000, 352000, 2790000, 1640000, 580000],
    [2024, 3010000, 1590000, 2410000, 446000, 3220000, 1950000, 560000],
    [2025, 3480000, 1805000, 2742000, 551000, 3710000, 2340000, 530000],
  ];
  return {
    fileName: "sample-company.csv",
    uploadDate: new Date(),
    sheets: [
      {
        name: "Sample company",
        columns,
        currency: "INR",
        rows: values.map((row) => Object.fromEntries(columns.map((c, i) => [c, row[i]]))),
      },
    ],
  };
}
