import Papa from "papaparse";
import type { DataRow, SheetData } from "../types/data";

export interface ParseResult {
  sheets: SheetData[];
  success: boolean;
  error?: string;
}

type Cell = unknown;

const FINANCIAL_KEYWORDS = [
  "revenue", "sales", "profit", "loss", "expense", "cost", "income", "price",
  "amount", "total", "balance", "payment", "invoice", "transaction", "account",
  "debit", "credit", "asset", "liabilit", "equity", "tax", "interest", "margin",
  "budget", "forecast", "variance", "ytd", "quarter", "fiscal", "turnover", "spend", "spent",
  "salary", "wage", "fee", "value", "earning", "ebitda", "cogs", "debt", "inventory", "qty", "quantity",
];

const NOT_FINANCIAL =
  "No financial data was found. The first row should have column names such as Year, Revenue or Expenses.";

const isFinancialData = (columns: string[]) =>
  columns.some((column) => FINANCIAL_KEYWORDS.some((keyword) => column.toLowerCase().includes(keyword)));

const textOf = (cell: Cell) => (cell === null || cell === undefined ? "" : String(cell).trim());

/** Reads "₹1,20,000", "$5.5", "(300)" (negative), "12%" and dates. Everything else stays text. */
function cleanCell(value: unknown): string | number {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return value;
  if (value instanceof Date) {
    // Excel dates can land a few seconds before midnight.
    const day = new Date(value.getTime() + 60_000);
    const two = (n: number) => String(n).padStart(2, "0");
    return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
  }
  const text = String(value).trim();
  const negative = /^\(.*\)$/.test(text);
  const bare = text
    .replace(/^\((.*)\)$/, "$1")
    .replace(/[$,€£¥₹\s]/g, "")
    .replace(/^(rs\.?|inr|usd|eur|gbp)/i, "")
    .replace(/%$/, "");
  if (!bare || Number.isNaN(Number(bare))) return text;
  return negative ? -Number(bare) : Number(bare);
}

function processRows(rows: Array<Record<string, unknown>>): DataRow[] {
  return rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, cleanCell(value)])));
}

/** The currency symbol used in the cells or headers, if there is one. */
function findCurrency(columns: string[], rows: Array<Record<string, unknown>>): string | null {
  const text = [...columns, ...rows.slice(0, 50).flatMap((row) => Object.values(row).filter((v) => typeof v === "string"))].join(" ");
  if (/₹|(^|[\s(])(rs\.?|inr)(?=[\s\d)]|$)/i.test(text)) return "INR";
  if (text.includes("$")) return "USD";
  if (text.includes("€")) return "EUR";
  if (text.includes("£")) return "GBP";
  return null;
}

function toSheet(name: string, columns: string[], rows: Array<Record<string, unknown>>): SheetData | null {
  if (!rows.length || !isFinancialData(columns)) return null;
  return { name, columns, rows: processRows(rows), currency: findCurrency(columns, rows) };
}

/** Finds the header row (files often start with a title) and reads the table below it. */
function tableToSheet(name: string, table: Cell[][]): SheetData | null {
  const section = findFirstValidSection(table.filter((row) => row.some((cell) => textOf(cell) !== "")));
  if (!section) return null;
  const columns = uniquifyHeaders(section.headerRow.map(textOf));
  const rows = section.dataRows.map((row) => Object.fromEntries(columns.map((c, i) => [c, row[i] ?? ""])));
  return toSheet(name, columns, rows);
}

async function readSheets(file: File): Promise<Array<SheetData | null>> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv")) {
    const { data } = Papa.parse<string[]>(await file.text(), { skipEmptyLines: true });
    return [tableToSheet("Sheet1", data)];
  }
  if (/\.xlsx?$/.test(name)) {
    // Loaded only when needed: it is by far the largest library in the app.
    const XLSX = await import("xlsx");
    const workbook = XLSX.read(await file.arrayBuffer(), { cellDates: true });
    return workbook.SheetNames.map((sheet) =>
      tableToSheet(sheet, XLSX.utils.sheet_to_json<Cell[]>(workbook.Sheets[sheet], { header: 1, defval: "" })),
    );
  }
  if (name.endsWith(".json")) {
    const rows: unknown = JSON.parse(await file.text());
    if (!Array.isArray(rows)) throw new Error("The JSON file must contain a list of rows.");
    const records = rows.filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null);
    return [toSheet("Sheet1", [...new Set(records.flatMap(Object.keys))], records)];
  }
  throw new Error("This file type is not supported. Use CSV, Excel, JSON, PDF, PNG or JPG.");
}

export async function parseFile(file: File): Promise<ParseResult> {
  try {
    const sheets = (await readSheets(file)).filter((sheet) => sheet !== null);
    return sheets.length ? { success: true, sheets } : { success: false, error: NOT_FINANCIAL, sheets: [] };
  } catch (error) {
    const reason = error instanceof SyntaxError ? "The JSON file is not valid." : (error as Error).message;
    return { success: false, error: reason || "The file could not be read.", sheets: [] };
  }
}

/** Avoid duplicate keys overwriting cells. */
function uniquifyHeaders(headers: string[]): string[] {
  const counts = new Map<string, number>();
  return headers.map((raw, i) => {
    const base = raw || `Column_${i + 1}`;
    const n = (counts.get(base) ?? 0) + 1;
    counts.set(base, n);
    return n === 1 ? base : `${base}_${n}`;
  });
}

const isNumber = (cell: Cell) => typeof cleanCell(cell) === "number";

function findFirstValidSection(rows: Cell[][]): { headerRow: Cell[]; dataRows: Cell[][] } | null {
  for (const [i, header] of rows.entries()) {
    const filled = header.filter((cell) => textOf(cell) !== "");
    // A header has a label and a value column, and is mostly words (or years such as 2023).
    if (filled.length < 2) continue;

    const dataRows: Cell[][] = [];
    for (const row of rows.slice(i + 1)) {
      if (row.length < header.length * 0.5) break;
      const hasNumbers = row.some(isNumber);
      // A second row of words starts another table.
      if (!hasNumbers && row.filter((cell) => textOf(cell) !== "").length > 1 && dataRows.length) break;
      if (hasNumbers) dataRows.push(row);
    }
    if (dataRows.length) return { headerRow: header, dataRows };
  }
  return null;
}
