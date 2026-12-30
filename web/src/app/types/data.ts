/** Shared table shapes (pure types — safe to import from .ts utilities). */

export interface DataRow {
  [key: string]: string | number;
}

export interface SheetData {
  name: string;
  columns: string[];
  rows: DataRow[];
  /** ISO code read from symbols such as ₹ or $ in the file. */
  currency?: string | null;
}

export interface UploadedData {
  fileName: string;
  sheets: SheetData[];
  uploadDate: Date;
  /** True for PDFs and images, whose figures are stored on the server. */
  onServer?: boolean;
}

/** One answer in the chat, from the server or worked out in the browser. */
export interface Answer {
  message: string;
  sql?: string | null;
  table?: Array<Record<string, unknown>>;
  visualizations?: Visualization[];
  kpis?: KPICard[];
  insights?: Insight[];
  currency?: string | null;
  limitations?: string[];
  suggestions?: string[];
  /** How the question was read, as short labels. */
  reading?: string[];
  /** The main figure, unrounded. */
  value?: number;
}

/** Enhanced backend response types */
export interface KPICard {
  label: string;
  value: string | number;
  unit?: string | null;
  change?: number | null;
  change_period?: string | null;
  trend?: "up" | "down" | "neutral" | null;
  sentiment?: "positive" | "negative" | "neutral" | null;
}

export interface Visualization {
  viz_type:
    | "bar"
    | "line"
    | "pie"
    | "area"
    | "scatter"
    | "multi_bar"
    | "multi_line"
    | "stacked_bar"
    | "stacked_area";
  data: Array<Record<string, unknown>>;
  title?: string | null;
  x_axis_label?: string | null;
  y_axis_label?: string | null;
  value_format?: "currency" | "percent" | "number" | "integer";
  currency?: string | null;
  show_legend?: boolean;
  colors?: string[] | null;
}

export interface Insight {
  insight_type:
    | "summary"
    | "trend"
    | "anomaly"
    | "recommendation"
    | "warning"
    | "comparison"
    | "correlation";
  title?: string | null;
  content: string;
  severity?: "info" | "success" | "warning" | "error" | null;
  confidence?: number | null;
}

export interface EnhancedAskResponse {
  question: string;
  intent: string;
  sql: string | null;
  execution_method: "sql" | "calculation" | "retrieval" | "explanation";
  answer_text: string;
  table?: Array<Record<string, unknown>> | null;
  kpis?: KPICard[] | null;
  visualizations?: Visualization[] | null;
  insights?: Insight[] | null;
  data_source?: string | null;
  period_coverage?: string | null;
  currency?: string | null;
  units?: string | null;
  confidence: number;
  limitations?: string[] | null;
  follow_up_suggestions?: string[] | null;
}
