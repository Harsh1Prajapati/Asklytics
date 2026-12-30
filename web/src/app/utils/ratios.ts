/** Financial ratios. The same definitions as backend/app/services/financial_formulas_sql.py. */

import type { Concept } from "./table-model";

type Values = Partial<Record<Concept, number>>;

interface Ratio {
  key: string;
  asks: RegExp;
  needs: string;
  /** Shown as the generated SQL. */
  formula: string;
  compute: (v: Values) => number | null;
}

const div = (a: number | undefined | null, b: number | undefined, scale = 1) =>
  a === undefined || a === null || !b ? null : (scale * a) / b;
const minus = (a?: number, b?: number) => (a === undefined || b === undefined ? undefined : a - b);

const gross = (v: Values) => minus(v.revenue, v.cogs) ?? v.gross_profit;
const operating = (v: Values) => v.operating_income ?? minus(v.revenue, v.expenses);
const ebit = (v: Values) => v.operating_income ?? v.ebitda;
export const netProfit = (v: Values) => v.net_income ?? minus(v.revenue, v.expenses);

export const RATIOS: Ratio[] = [
  { key: "gross_margin_pct", asks: /gross (profit )?margin|\bgp margin/i, needs: "revenue and cost of goods sold (COGS)", formula: "100.0 * (revenue - cogs) / revenue", compute: (v) => div(gross(v), v.revenue, 100) },
  { key: "operating_margin_pct", asks: /operating (profit )?margin/i, needs: "revenue and operating income or expenses", formula: "100.0 * operating_income / revenue", compute: (v) => div(operating(v), v.revenue, 100) },
  { key: "ebitda_margin_pct", asks: /ebitda margin/i, needs: "revenue and EBITDA", formula: "100.0 * ebitda / revenue", compute: (v) => div(v.ebitda, v.revenue, 100) },
  { key: "net_profit_margin_pct", asks: /\bmargins?\b|\bnpm\b|profitability/i, needs: "revenue and net profit or expenses", formula: "100.0 * net_profit / revenue", compute: (v) => div(netProfit(v), v.revenue, 100) },
  { key: "roe_pct", asks: /\broe\b|return on (shareholders'? )?equity/i, needs: "net profit and shareholders' equity", formula: "100.0 * net_profit / equity", compute: (v) => div(v.net_income, v.equity, 100) },
  { key: "roa_pct", asks: /\broa\b|return on (total )?assets?/i, needs: "net profit and total assets", formula: "100.0 * net_profit / total_assets", compute: (v) => div(v.net_income, v.total_assets, 100) },
  { key: "roce_pct", asks: /\broce\b|return on capital/i, needs: "operating income, total assets and current liabilities", formula: "100.0 * operating_income / (total_assets - current_liabilities)", compute: (v) => div(ebit(v), minus(v.total_assets, v.current_liabilities), 100) },
  { key: "current_ratio", asks: /current ratio|working capital ratio|liquidity ratio/i, needs: "current assets and current liabilities", formula: "current_assets / current_liabilities", compute: (v) => div(v.current_assets, v.current_liabilities) },
  { key: "quick_ratio", asks: /quick ratio|acid test/i, needs: "current assets, inventory and current liabilities", formula: "(current_assets - inventory) / current_liabilities", compute: (v) => div(minus(v.current_assets, v.inventory ?? 0), v.current_liabilities) },
  { key: "debt_to_equity", asks: /debt[ /-]*(to[ -]*)?equity|\bd\/e\b|\bgearing\b|\bleverage\b/i, needs: "total debt and shareholders' equity", formula: "total_debt / equity", compute: (v) => div(v.total_debt, v.equity) },
  { key: "interest_coverage", asks: /interest cover(age)?|times interest earned/i, needs: "operating income and interest expense", formula: "operating_income / interest_expense", compute: (v) => div(ebit(v), v.interest_expense) },
  { key: "asset_turnover", asks: /asset turnover/i, needs: "revenue and total assets", formula: "revenue / total_assets", compute: (v) => div(v.revenue, v.total_assets) },
  { key: "inventory_days", asks: /inventory days|days (of )?inventory|\bdio\b/i, needs: "inventory and COGS", formula: "365.0 * inventory / cogs", compute: (v) => div(v.inventory, v.cogs, 365) },
  { key: "receivable_days", asks: /receivables? days|days sales outstanding|\bdso\b/i, needs: "receivables and revenue", formula: "365.0 * receivables / revenue", compute: (v) => div(v.receivables, v.revenue, 365) },
  { key: "payable_days", asks: /payables? days|days payable|\bdpo\b/i, needs: "payables and COGS", formula: "365.0 * payables / cogs", compute: (v) => div(v.payables, v.cogs, 365) },
  { key: "eps", asks: /\beps\b|earnings per share/i, needs: "net profit and number of shares", formula: "net_profit / shares", compute: (v) => v.eps ?? div(v.net_income, v.shares) },
  { key: "pe_ratio", asks: /\bp\/?e ratio|price to earnings/i, needs: "share price, number of shares and net profit", formula: "share_price * shares / net_profit", compute: (v) => div(v.share_price, v.eps ?? div(v.net_income, v.shares) ?? undefined) },
  { key: "gross_profit", asks: /gross profit/i, needs: "revenue and cost of goods sold (COGS)", formula: "revenue - cogs", compute: (v) => gross(v) ?? null },
];

export const ALL_RATIOS = /\b(all|every|key|financial) (ratios?|metrics|formulas)\b|\bkpis?\b|ratio dashboard/i;
