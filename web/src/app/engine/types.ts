import type { ValueKind } from "../utils/format";
import type { Concept } from "../utils/table-model";

export type Row = Record<string, string | number | null>;
export type Role = "time" | "measure" | "dimension" | "id";
export type Grain = "day" | "week" | "month" | "quarter" | "year" | "weekday";

export interface Column {
  name: string;
  label: string;
  role: Role;
  kind: ValueKind;
  /** Amounts can be added up. Prices, rates and scores can only be averaged. */
  additive: boolean;
  /** A balance on one day, such as debt or inventory. Adding years together would be wrong. */
  balance: boolean;
  concept?: Concept;
  /** Distinct values of a text column, most frequent first. */
  values: string[];
  distinct: number;
  missing: number;
}

/** Where the rows sit in time. "order" columns hold month names or labels without a year. */
export interface TimeAxis {
  column: string;
  type: "date" | "year" | "order";
  /** Column used in WHERE and ORDER BY. */
  key: string;
  grain: Grain;
  first: string | number;
  last: string | number;
  /** The last period has clearly fewer days than a full one. */
  partial: boolean;
}

export interface Dataset {
  table: string;
  rows: Row[];
  columns: Column[];
  time: TimeAxis | null;
  currency: string | null;
  notes: string[];
}

/** From (included) to (not included), as an ISO date, a year or an order number. */
export interface Span {
  label: string;
  from: string | number;
  to: string | number;
}

export interface Metric {
  label: string;
  /** Aggregate SQL expression. */
  sql: string;
  kind: ValueKind;
  additive: boolean;
  how: "sum" | "avg" | "median" | "min" | "max" | "count" | "ratio";
  column?: string;
}

export type Group = { type: "column"; column: string; label: string } | { type: "time"; grain: Grain; label: string };

export interface Filter {
  column: string;
  label: string;
  sql: string;
  /** Text values, when the filter names them. */
  values?: string[];
}

export type Intent =
  | "value" | "rank" | "trend" | "growth" | "cagr" | "running" | "share" | "compare" | "forecast" | "why"
  | "relate" | "outliers" | "spread" | "overview" | "rows" | "columns" | "quality" | "pareto" | "ratios" | "help";

export interface Plan {
  intent: Intent;
  metrics: Metric[];
  groups: Group[];
  where: Filter[];
  having: string[];
  spans: Span[];
  /** "Top product in each region": the group to repeat the ranking for. */
  each?: Group;
  direction: "DESC" | "ASC";
  limit: number | null;
  horizon: number;
  /** Things the reader should know about how the question was read. */
  notes: string[];
  /** Words that could not be used. */
  unknown: string[];
}
