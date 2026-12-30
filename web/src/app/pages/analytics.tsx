import { useMemo, useState } from "react";
import { BarChart3 } from "lucide-react";
import { useNavigate } from "react-router";

import { EnhancedChart } from "../components/enhanced-chart";
import { Navbar } from "../components/navbar";
import { ResultTable } from "../components/result-table";
import { useData } from "../contexts/data-context";
import type { Visualization } from "../types/data";
import { formatCompact, formatNumber, humanize, valueKind } from "../utils/format";
import {
  aggregate, buildModel, groupRows, isAverageOnly, periodLabel, round, sortByPeriod,
} from "../utils/table-model";
import type { TableModel } from "../utils/table-model";
import { sampleData } from "../utils/upload-file";

const selectClass =
  "rounded-lg border border-input bg-input-background px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-ring";
const panel = "rounded-xl border border-border bg-card p-4 shadow-sm sm:p-6";

export function Analytics() {
  const { data, setData } = useData();
  const navigate = useNavigate();
  const models = useMemo(
    () =>
      (data?.sheets ?? [])
        .map((sheet) => ({ name: sheet.name, model: buildModel(sheet) }))
        .filter(({ model }) => model.measures.length > 0 && model.rows.length > 0),
    [data],
  );
  const [sheet, setSheet] = useState(0);
  const current = models[sheet] ?? models[0];

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="mb-1">Analytics</h1>
            <p className="text-muted-foreground">{data ? data.fileName : "Charts for your uploaded file"}</p>
          </div>
          {models.length > 1 && (
            <label className="flex items-center gap-2 text-sm">
              Sheet
              <select className={selectClass} value={sheet} onChange={(e) => setSheet(Number(e.target.value))}>
                {models.map(({ name }, index) => (
                  <option key={name} value={index}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {current ? (
          <Charts key={`${data?.fileName}-${sheet}`} model={current.model} />
        ) : (
          <section className={`${panel} py-16 text-center`}>
            <BarChart3 className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
            <h2 className="mb-2">{data ? "No numbers to chart" : "No file yet"}</h2>
            <p className="mb-6 text-muted-foreground">
              {data ? "This file has no columns with amounts." : "Upload a file, or look around with sample data."}
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => navigate("/welcome")}
                className="rounded-lg bg-primary px-5 py-2.5 text-primary-foreground hover:bg-primary/90"
              >
                Upload a file
              </button>
              <button
                type="button"
                onClick={() => setData(sampleData())}
                className="rounded-lg border border-border px-5 py-2.5 hover:bg-muted/60"
              >
                Try sample data
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

function Charts({ model }: { model: TableModel }) {
  const { period, concepts, measures, currency } = model;
  const categories = model.dimensions.filter((d) => {
    const distinct = new Set(model.rows.map((r) => String(r[d]))).size;
    return distinct > 1 && distinct <= Math.max(50, model.rows.length / 2);
  });
  const [metric, setMetric] = useState(concepts.get("revenue") ?? measures[0]);
  const [compare, setCompare] = useState(concepts.get("expenses") ?? concepts.get("cogs") ?? "");
  const [category, setCategory] = useState(categories[0] ?? "");

  const kind = valueKind(metric);
  const show = (value: number) => formatNumber(value, kind, currency);
  const second = compare && compare !== metric && valueKind(compare) === kind ? compare : "";

  const series = period
    ? sortByPeriod([...groupRows(model.rows, periodLabel(model))], ([name]) => name).map(([name, rows]) => ({
        name,
        [metric]: aggregate(rows, metric) ?? 0,
        ...(second ? { [second]: aggregate(rows, second) ?? 0 } : {}),
      }))
    : [];
  const groups = category
    ? [...groupRows(model.rows, (r) => String(r[category]))]
        .map(([name, rows]) => ({ name, value: aggregate(rows, metric) ?? 0 }))
        .sort((a, b) => b.value - a.value)
    : [];

  const at = (index: number) => series.at(index) as Record<string, string | number> | undefined;
  const number = (row: Record<string, string | number> | undefined) => (row ? (row[metric] as number) : 0);
  const best = [...series].sort((a, b) => number(b) - number(a))[0];
  const change = series.length > 1 && number(at(-2)) ? (100 * (number(at(-1)) - number(at(-2)))) / Math.abs(number(at(-2))) : null;

  const cards: Array<[string, string, string]> = [
    [
      `${isAverageOnly(metric) ? "Average" : "Total"} ${humanize(metric)}`,
      formatCompact(aggregate(model.rows, metric) ?? 0, kind, currency),
      `${model.rows.length} rows`,
    ],
  ];
  if (change !== null) cards.push(["Latest change", `${change > 0 ? "+" : ""}${change.toFixed(1)}%`, `${at(-1)!.name} compared with ${at(-2)!.name}`]);
  if (best && series.length > 1) cards.push(["Best period", String(best.name), show(number(best))]);
  if (groups.length) cards.push([`Top ${humanize(category)}`, groups[0].name, show(groups[0].value)]);

  const viz = (title: string, data: Visualization["data"], type: Visualization["viz_type"]): Visualization => ({
    viz_type: type,
    title,
    data,
    value_format: kind,
    currency,
  });
  const options = (items: string[]) =>
    items.map((item) => (
      <option key={item} value={item}>
        {humanize(item)}
      </option>
    ));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2">
          Show
          <select className={selectClass} value={metric} onChange={(e) => setMetric(e.target.value)}>
            {options(measures)}
          </select>
        </label>
        {measures.length > 1 && (
          <label className="flex items-center gap-2">
            Compare with
            <select className={selectClass} value={second} onChange={(e) => setCompare(e.target.value)}>
              <option value="">Nothing</option>
              {options(measures.filter((m) => m !== metric && valueKind(m) === kind))}
            </select>
          </label>
        )}
        {categories.length > 1 && (
          <label className="flex items-center gap-2">
            Split by
            <select className={selectClass} value={category} onChange={(e) => setCategory(e.target.value)}>
              {options(categories)}
            </select>
          </label>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map(([label, value, note]) => (
          <div key={label} className={panel}>
            <p className="mb-1 text-sm text-muted-foreground">{label}</p>
            <p className="mb-1 truncate text-2xl font-semibold" title={value}>
              {value}
            </p>
            <p className="text-sm text-muted-foreground">{note}</p>
          </div>
        ))}
      </div>

      {series.length > 1 && (
        <div className={panel}>
          <EnhancedChart
            visualization={viz(`${humanize(metric)}${second ? ` and ${humanize(second)}` : ""} by ${humanize(period!).toLowerCase()}`, series, second ? "multi_line" : "line")}
          />
        </div>
      )}
      {groups.length > 0 && (
        <div className={panel}>
          <EnhancedChart
            visualization={viz(
              `${humanize(metric)} by ${humanize(category).toLowerCase()}`,
              groups.slice(0, 15).map((g) => ({ name: g.name, [metric]: g.value })),
              "bar",
            )}
          />
        </div>
      )}
      {series.length > 1 && (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <h3 className="px-4 py-3 text-sm font-semibold">Change from one period to the next</h3>
          <ResultTable
            currency={currency}
            rows={series.map((row, index) => {
              const value = number(row);
              const before = index ? number(series[index - 1]) : 0;
              return {
                [period!]: row.name,
                [metric]: value,
                "Change %": index && before ? round((100 * (value - before)) / Math.abs(before)) : "",
              };
            })}
          />
        </div>
      )}
    </div>
  );
}
