/** Understands an uploaded sheet: which column is time, which are amounts, which are categories. */

import type { DataRow, SheetData } from "../types/data";

export type Concept =
  | "revenue" | "cogs" | "expenses" | "net_income" | "gross_profit" | "operating_income" | "ebitda"
  | "other_income" | "profit_before_tax" | "interest_expense" | "depreciation" | "equity"
  | "total_assets" | "current_assets" | "current_liabilities" | "inventory" | "receivables"
  | "payables" | "total_debt" | "shares" | "share_price" | "eps";

/** Order matters: the specific names come before the general ones they contain. */
export const CONCEPTS: Array<[Concept, RegExp]> = [
  ["other_income", /\bother income\b/i],
  ["gross_profit", /\bgross profit\b/i],
  ["operating_income", /\boperating (income|profit)\b|\bebit\b/i],
  ["ebitda", /\bebitda\b/i],
  ["profit_before_tax", /\bprofit before tax\b|\bpbt\b/i],
  ["eps", /\beps\b|\bearnings per share\b/i],
  ["net_income", /\bnet (income|profits?|earnings?)\b|\bprofit after tax\b|\bpat\b|\bbottom line\b|\bprofits?\b|\bearnings\b/i],
  ["interest_expense", /\binterest( expenses?| costs?)?\b|\bfinance costs?\b/i],
  ["depreciation", /\bdepreciation\b|\bamorti[sz]ation\b/i],
  ["cogs", /\bcogs\b|\bcost of (goods( sold)?|sales|revenue)\b/i],
  ["expenses", /\bexpen[sc]es?\b|\bexpenditure\b|\bspend(ing)?\b|\bcosts?\b/i],
  ["current_assets", /\bcurrent assets?\b/i],
  ["current_liabilities", /\bcurrent liabilit(y|ies)\b/i],
  ["total_assets", /\btotal assets?\b|^assets?$/i],
  ["equity", /\bequity\b/i],
  ["inventory", /\binventor(y|ies)\b/i],
  ["receivables", /\breceivables?\b/i],
  ["payables", /\bpayables?\b/i],
  ["total_debt", /\bdebt\b|\bborrowings?\b/i],
  ["share_price", /\bshare price\b|\bstock price\b/i],
  ["shares", /\bshares\b/i],
  ["revenue", /\brevenues?\b|\bsales\b|\bturnover\b|\btop line\b|\btotal income\b/i],
];

export interface TableModel {
  rows: DataRow[];
  columns: string[];
  /** Time column, or null. */
  period: string | null;
  measures: string[];
  dimensions: string[];
  concepts: Map<Concept, string>;
  currency: string | null;
}

const PERIOD_NAMES = [/\bdate\b/i, /\b(year|fy|fiscal|period)\b/i, /\b(quarter|qtr)\b/i, /\bmonth\b/i];
const NOT_AMOUNT = /\b(id|code|zip|pin|phone|mobile|year|fy|month|day|week|date|quarter|qtr|sr|serial|s no|no)\b/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export const words = (text: string) =>
  text.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-/.()]+/g, " ").replace(/\s+/g, " ").trim();

function isYear(value: unknown): boolean {
  return /^(fy\s*)?(19|20)\d{2}(\s*[-/]\s*\d{2,4})?$/i.test(String(value).trim());
}

/** Position on the time line, so "Jan, Feb, Mar" and "Q1 2024, Q2 2024" sort correctly. */
export function periodOrder(value: unknown): number {
  const text = String(value).trim().toLowerCase();
  const iso = text.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
  if (iso) return Number(iso[1]) * 372 + Number(iso[2]) * 31 + Number(iso[3] ?? 0);
  const year = Number(text.match(/(?:19|20)\d{2}/)?.[0] ?? 0);
  const quarter = Number(text.match(/\bq([1-4])\b/)?.[1] ?? 0);
  const month = MONTHS.findIndex((m) => new RegExp(`\\b${m}`).test(text)) + 1;
  if (year || quarter || month) return year * 372 + (quarter ? quarter * 93 : month * 31);
  return Number.isFinite(Number(text)) ? Number(text) : 0;
}

export function sortByPeriod<T>(items: T[], read: (item: T) => unknown): T[] {
  return [...items].sort((a, b) => periodOrder(read(a)) - periodOrder(read(b)));
}

/** PDF facts arrive as year/metric/value rows; turn them into one column per metric. */
export function widen(sheet: SheetData): { rows: DataRow[]; columns: string[] } {
  const find = (name: string) => sheet.columns.find((c) => c.toLowerCase() === name);
  const time = find("year") ?? find("period");
  const metric = find("metric");
  const value = find("value");
  if (!time || !metric || !value) return { rows: sheet.rows, columns: sheet.columns };

  const byPeriod = new Map<string, DataRow>();
  const columns = [time];
  for (const row of sheet.rows) {
    const key = String(row[time]);
    const name = String(row[metric]).trim();
    if (!name || typeof row[value] !== "number") continue;
    if (!columns.includes(name)) columns.push(name);
    const target = byPeriod.get(key) ?? { [time]: key };
    if (target[name] === undefined) target[name] = row[value];
    byPeriod.set(key, target);
  }
  return { rows: sortByPeriod([...byPeriod.values()], (r) => r[time]), columns };
}

export function detectCurrency(sheet: SheetData): string | null {
  if (sheet.currency) return sheet.currency;
  const column = sheet.columns.find((c) => /^currency$/i.test(c.trim()));
  const code = column ? String(sheet.rows.find((r) => r[column])?.[column] ?? "").toUpperCase() : "";
  if (/^[A-Z]{3}$/.test(code)) return code;
  const names = sheet.columns.join(" ");
  if (/₹|\binr\b|\brs\b|rupee|lakh|crore/i.test(names)) return "INR";
  if (/\$|\busd\b|dollar/i.test(names)) return "USD";
  if (/€|\beur\b|euro/i.test(names)) return "EUR";
  if (/£|\bgbp\b|pound/i.test(names)) return "GBP";
  return null;
}

export function buildModel(sheet: SheetData): TableModel {
  const { rows, columns } = widen(sheet);
  const filled = (c: string) => rows.map((r) => r[c]).filter((v) => v !== "" && v !== undefined && v !== null);
  const numeric = (c: string) => {
    const values = filled(c);
    return values.length > 0 && values.filter((v) => typeof v === "number").length >= values.length * 0.8;
  };

  let period: string | null = null;
  for (const name of PERIOD_NAMES) {
    period = columns.find((c) => name.test(words(c)) && filled(c).length > 0) ?? null;
    if (period) break;
  }
  period ??= columns.find((c) => filled(c).length > 1 && filled(c).every(isYear)) ?? null;

  const measures = columns.filter((c) => c !== period && numeric(c) && !NOT_AMOUNT.test(words(c)));
  const dimensions = columns.filter(
    (c) => c !== period && !measures.includes(c) && filled(c).length > 0 && !/^(currency|raw)$/i.test(c),
  );
  const concepts = new Map<Concept, string>();
  for (const measure of measures) {
    const concept = CONCEPTS.find(([, pattern]) => pattern.test(words(measure)))?.[0];
    if (concept && !concepts.has(concept)) concepts.set(concept, measure);
  }
  return { rows, columns, period, measures, dimensions, concepts, currency: detectCurrency(sheet) };
}

/** Prices, rates and percentages must be averaged; everything else can be added up. */
export function isAverageOnly(column: string): boolean {
  return /%|_pct\b|\b(percent|percentage|rate|ratio|margin|price|average|avg|eps|age|rating|score)\b/i.test(words(column));
}

export function numbers(rows: DataRow[], column: string): number[] {
  return rows.map((r) => r[column]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
}

export const round = (value: number) => Math.round(value * 100) / 100;

export function aggregate(rows: DataRow[], column: string, how?: "sum" | "average"): number | null {
  const values = numbers(rows, column);
  if (!values.length) return null;
  const sum = values.reduce((a, b) => a + b, 0);
  return round((how ?? (isAverageOnly(column) ? "average" : "sum")) === "average" ? sum / values.length : sum);
}

/** Long lists of dates are shown per month. */
export function periodLabel(model: TableModel): (row: DataRow) => string {
  const column = model.period!;
  const distinct = new Set(model.rows.map((r) => String(r[column])));
  const dates = [...distinct].every((v) => /^\d{4}-\d{2}-\d{2}/.test(v));
  return (row) => (dates && distinct.size > 12 ? String(row[column]).slice(0, 7) : String(row[column]).trim());
}

export function groupRows(rows: DataRow[], key: (row: DataRow) => string): Map<string, DataRow[]> {
  const groups = new Map<string, DataRow[]>();
  const spelling = new Map<string, string>();
  for (const row of rows) {
    const raw = key(row).trim();
    if (!raw || raw === "undefined") continue;
    const name = spelling.get(raw.toLowerCase()) ?? raw;
    spelling.set(raw.toLowerCase(), name);
    groups.set(name, [...(groups.get(name) ?? []), row]);
  }
  return groups;
}
