import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart,
  ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from "recharts";
import type { Visualization } from "../types/data";
import { formatCompact, formatNumber, humanize } from "../utils/format";
import type { ValueKind } from "../utils/format";

const COLORS = ["#1e7a5c", "#f59e0b", "#3b82f6", "#ef4444", "#8b5cf6", "#06b6d4"];
const LABEL_KEYS = ["name", "period", "category"];

const tooltipStyle = {
  backgroundColor: "var(--card)",
  color: "var(--card-foreground)",
  border: "1px solid var(--border)",
  borderRadius: "0.5rem",
};

export function EnhancedChart({
  visualization,
  currency,
}: {
  visualization: Visualization;
  currency?: string | null;
}) {
  const { data, title, viz_type } = visualization;
  const colors = visualization.colors ?? COLORS;
  const money = visualization.currency ?? currency;
  const kind: ValueKind =
    visualization.value_format === "percent" || visualization.value_format === "currency"
      ? visualization.value_format
      : "number";
  const keys = [...new Set(data.flatMap((row) => Object.keys(row)))];
  const labelKey = LABEL_KEYS.find((k) => keys.includes(k)) ?? keys[0];
  const series = keys.filter((k) => k !== labelKey);
  // Server charts call a single series "value"; the axis label holds its real name.
  const seriesName = (key: string) =>
    key === "value" ? (visualization.y_axis_label ?? "Value") : humanize(key);
  if (!data.length || !series.length) return null;

  const tooltip = (
    <Tooltip
      contentStyle={tooltipStyle}
      cursor={{ fill: "var(--muted)", opacity: 0.4 }}
      formatter={(value: number, name: string) => [formatNumber(value, kind, money), name]}
    />
  );
  const axes = [
    <CartesianGrid key="grid" strokeDasharray="3 3" stroke="var(--border)" vertical={false} />,
    <XAxis key="x" dataKey={labelKey} stroke="var(--muted-foreground)" fontSize={12} tickLine={false} minTickGap={12} />,
    <YAxis
      key="y"
      stroke="var(--muted-foreground)"
      fontSize={12}
      width={72}
      tickLine={false}
      axisLine={false}
      tickFormatter={(value: number) => formatCompact(value, kind, money)}
    />,
  ];
  const legend = series.length > 1 ? <Legend /> : null;

  let body;
  if (viz_type === "pie") {
    body = (
      <PieChart>
        <Pie data={data} dataKey={series[0]} nameKey={labelKey} innerRadius={60} outerRadius={100} paddingAngle={2}>
          {data.map((_, index) => (
            <Cell key={index} fill={colors[index % colors.length]} />
          ))}
        </Pie>
        <Legend />
        {tooltip}
      </PieChart>
    );
  } else if (viz_type === "scatter") {
    const line = { stroke: "var(--muted-foreground)", fontSize: 12, tickLine: false };
    body = (
      <ScatterChart margin={{ top: 8, right: 16, bottom: 16 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
        <XAxis type="number" dataKey="x" name={visualization.x_axis_label ?? "x"} {...line} tickFormatter={(v: number) => formatCompact(v, "number")} label={{ value: visualization.x_axis_label ?? "", position: "insideBottom", offset: -10, fontSize: 12, fill: "var(--muted-foreground)" }} />
        <YAxis type="number" dataKey="y" name={visualization.y_axis_label ?? "y"} width={72} axisLine={false} {...line} tickFormatter={(v: number) => formatCompact(v, kind, money)} />
        <Tooltip contentStyle={tooltipStyle} formatter={(value: number, name: string) => [formatNumber(value, name === visualization.y_axis_label ? kind : "number", money), name]} />
        <Scatter data={data} fill={colors[0]} fillOpacity={0.45} />
      </ScatterChart>
    );
  } else if (viz_type.includes("line") || viz_type.includes("area")) {
    body = (
      <LineChart data={data} margin={{ top: 8, right: 16 }}>
        {axes}
        {tooltip}
        {legend}
        {series.map((key, index) => (
          <Line
            key={key}
            dataKey={key}
            name={seriesName(key)}
            stroke={colors[index % colors.length]}
            strokeWidth={2.5}
            strokeDasharray={key === "Forecast" ? "6 5" : undefined}
            dot={data.length <= 24 ? { r: 4, fill: colors[index % colors.length] } : false}
            activeDot={{ r: 6 }}
          />
        ))}
      </LineChart>
    );
  } else {
    body = (
      <BarChart data={data} margin={{ top: 8, right: 16 }}>
        {axes}
        {tooltip}
        {legend}
        {series.map((key, index) => (
          <Bar
            key={key}
            dataKey={key}
            name={seriesName(key)}
            fill={colors[index % colors.length]}
            stackId={viz_type.startsWith("stacked") ? "all" : undefined}
            radius={viz_type.startsWith("stacked") ? 0 : [6, 6, 0, 0]}
            maxBarSize={64}
          />
        ))}
      </BarChart>
    );
  }

  return (
    <figure className="w-full">
      {title && <figcaption className="mb-3 text-sm font-semibold">{title}</figcaption>}
      <ResponsiveContainer width="100%" height={300}>
        {body}
      </ResponsiveContainer>
    </figure>
  );
}
