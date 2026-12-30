/** How column names and numbers are written everywhere in the app. */

const SYMBOLS: Record<string, string> = { INR: "₹", USD: "$", EUR: "€", GBP: "£", JPY: "¥" };

const LABELS: Record<string, string> = {
  net_income: "Net profit",
  cogs: "Cost of goods sold",
  ebitda: "EBITDA",
  eps: "EPS",
  pe_ratio: "P/E ratio",
  roe_pct: "Return on equity",
  roa_pct: "Return on assets",
  roce_pct: "Return on capital employed",
};

const MONEY =
  /revenue|sales|turnover|amount|price|cost|cogs|expen[sc]|spend|value|profit|loss|income|salary|wage|tax|budget|balance|payment|debit|credit|asset|liabilit|equity|debt|ebitda|depreciation|interest|invoice|fee|\bpbt\b|\beps\b/i;
const PLAIN = /qty|quantity|units?\b|count|number|_ratio|_days|_to_|coverage|turnover$|\bratio\b|\bdays\b/i;

export function currencySymbol(currency?: string | null): string {
  if (!currency) return "";
  return SYMBOLS[currency.toUpperCase()] ?? `${currency} `;
}

export type ValueKind = "percent" | "currency" | "number";

export function valueKind(column: string): ValueKind {
  if (/_pct$|%|percent|\bmargin\b|\bgrowth\b/i.test(column)) return "percent";
  if (/^(asset_turnover|interest_coverage)$/.test(column)) return "number";
  if (/^turnover$/i.test(column)) return "currency";
  if (PLAIN.test(column)) return "number";
  return MONEY.test(column) ? "currency" : "number";
}

export function humanize(column: string): string {
  if (LABELS[column]) return LABELS[column];
  if (!/^[a-z0-9_]+$/.test(column) || !column.includes("_")) {
    return column === column.toLowerCase() ? column.charAt(0).toUpperCase() + column.slice(1) : column;
  }
  const growth = column.match(/^(?:yoy_)?(.+)_growth_pct$/);
  if (growth) return `${humanize(growth[1])} growth`;
  const text = column.replace(/_pct$/, "").replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function withSign(value: number, currency: string | null | undefined, body: string): string {
  return `${value < 0 ? "-" : ""}${currencySymbol(currency)}${body}`;
}

export function formatNumber(value: number, kind: ValueKind, currency?: string | null): string {
  const locale = currency === "INR" ? "en-IN" : "en-US";
  if (kind === "percent") return `${value.toLocaleString(locale, { maximumFractionDigits: 2 })}%`;
  const body = Math.abs(value).toLocaleString(locale, { maximumFractionDigits: 2 });
  return kind === "currency" ? withSign(value, currency, body) : `${value < 0 ? "-" : ""}${body}`;
}

/** Short form for chart axes and cards: 1.5M, or 1.5Cr for rupees. */
export function formatCompact(value: number, kind: ValueKind, currency?: string | null): string {
  if (kind === "percent") return formatNumber(value, kind);
  const size = Math.abs(value);
  const steps: Array<[number, string]> =
    currency === "INR" ? [[1e7, "Cr"], [1e5, "L"], [1e3, "K"]] : [[1e9, "B"], [1e6, "M"], [1e3, "K"]];
  const step = steps.find(([limit]) => size >= limit);
  const body = step
    ? `${(size / step[0]).toLocaleString("en-US", { maximumFractionDigits: 2 })}${step[1]}`
    : size.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return kind === "currency" ? withSign(value, currency, body) : `${value < 0 ? "-" : ""}${body}`;
}

/** One table cell. Years and other labels are never formatted as amounts. */
export function formatCell(column: string, value: unknown, currency?: string | null): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value !== "number" || /year|period|month|date|quarter|\bid\b/i.test(column)) return String(value);
  return formatNumber(value, valueKind(column), currency);
}
