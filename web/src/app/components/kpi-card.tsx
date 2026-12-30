import { Minus, TrendingDown, TrendingUp } from "lucide-react";
import type { KPICard as KPICardType } from "../types/data";
import { formatCompact } from "../utils/format";

export function KPICard({ kpi, currency }: { kpi: KPICardType; currency?: string | null }) {
  const change = kpi.change ?? 0;
  const Icon = change > 0 ? TrendingUp : change < 0 ? TrendingDown : Minus;
  const tone =
    kpi.sentiment === "positive"
      ? "text-emerald-600 dark:text-emerald-400"
      : kpi.sentiment === "negative"
        ? "text-red-600 dark:text-red-400"
        : "text-muted-foreground";
  const value =
    typeof kpi.value !== "number"
      ? kpi.value
      : kpi.unit === "%"
        ? formatCompact(kpi.value, "percent")
        : kpi.unit
          ? `${formatCompact(kpi.value, "number")} ${kpi.unit}`
          : formatCompact(kpi.value, "currency", currency);

  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
      <p className="mb-1 text-sm text-muted-foreground">{kpi.label}</p>
      <p className="mb-1 text-2xl font-semibold">{value}</p>
      {kpi.change !== null && kpi.change !== undefined && (
        <p className="flex flex-wrap items-center gap-1 text-sm">
          <Icon className={`h-4 w-4 ${tone}`} />
          <span className={tone}>
            {change > 0 ? "+" : ""}
            {change.toFixed(2)}
            {kpi.change_period?.startsWith("points") ? "" : "%"}
          </span>
          {kpi.change_period && <span className="text-muted-foreground">{kpi.change_period}</span>}
        </p>
      )}
    </div>
  );
}
