/** Carries out a plan: writes the SQL, runs it, and says what the result means. */

import type { Answer, DataRow, Insight, KPICard, Visualization } from "../types/data";
import { formatNumber, humanize } from "../utils/format";
import { quote } from "./database";
import type { Session } from "./database";
import { correlation, forecast, robustScores } from "./stats";
import { grainOf, nameOf, periodName, previous, shift, spanSql, startOf } from "./time";
import type { Column, Dataset, Grain, Group, Metric, Plan, Row, Span } from "./types";
import { countOf, mainMetric, plural, ratioMetrics, sumOf } from "./understand";

const list = (items: string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
const lower = (s: string) => s.replace(/\S+/g, (w) => (/^[A-Z]{2,}/.test(w) ? w : w.toLowerCase()));
/** "Total debt" must not become "Total total debt". */
const totalOf = (label: string) => `Total ${lower(label).replace(/^total /, "")}`;
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const tidy = (v: number) => (Math.abs(v) >= 1000 ? Math.round(v) : Math.round(v * 100) / 100);
const ITEM = "item";

export class Analyst {
  private queries: string[] = [];
  constructor(private session: Session, private set: Dataset, private plan: Plan) {}

  private run(sql: string): Row[] {
    if (!this.queries.includes(sql)) this.queries.push(sql);
    return this.session.run(sql);
  }
  private money = (v: number, m: Metric) => formatNumber(m.kind === "percent" ? Math.round(v * 10) / 10 : tidy(v), m.kind, this.set.currency);
  private percent = (v: number) => `${Math.abs(v) >= 100 ? Math.round(Math.abs(v)).toLocaleString("en-US") : Math.abs(Math.round(v * 10) / 10)}%`;

  private groupSql(g: Group): string {
    if (g.type === "column") return quote(g.column);
    const key = quote(this.set.time!.key);
    if (this.set.time!.type !== "date") return quote(this.set.time!.column);
    return {
      year: `strftime('%Y', ${key})`,
      quarter: `strftime('%Y', ${key}) || '-Q' || ((strftime('%m', ${key}) + 2) / 3)`,
      month: `strftime('%Y-%m', ${key})`,
      week: `date(${key}, 'weekday 0', '-6 days')`,
      day: key,
      weekday: `strftime('%w', ${key})`,
    }[g.grain];
  }
  private groupName(g: Group): string {
    if (g.type === "column") return this.set.columns.find((c) => c.name === g.column)!.label;
    return this.set.time!.type === "date" ? { year: "Year", quarter: "Quarter", month: "Month", week: "Week starting", day: "Date", weekday: "Weekday" }[g.grain] : humanize(this.set.time!.column);
  }
  private whereSql(spans: Span[], extra: string[] = []): string {
    const parts = this.plan.where.map((f) => f.sql);
    if (spans.length) parts.push(spans.length === 1 ? spanSql(this.set.time!, spans[0]) : `(${spans.map((s) => spanSql(this.set.time!, s)).join(" OR ")})`);
    parts.push(...extra);
    return parts.length ? `\nWHERE ${parts.join("\n  AND ")}` : "";
  }
  private from = () => `\nFROM ${quote(this.set.table)}`;

  private one(metric: Metric, spans: Span[], extra: string[] = []): number | null {
    const v = this.run(`SELECT ${metric.sql} AS ${quote(metric.label)}${this.from()}${this.whereSql(spans, extra)}`)[0]?.[metric.label];
    return typeof v === "number" ? v : null;
  }
  /** One row per group. */
  private many(groups: Group[], metrics: Metric[], spans: Span[], tail = "", extra: string[] = []): Row[] {
    const names = groups.map((g) => this.groupName(g));
    const keys = groups.map((g) => this.groupSql(g));
    const having = this.plan.having.length ? `\nHAVING ${this.plan.having.join(" AND ")}` : "";
    const known = groups.map((g, i) => (g.type === "column" ? `${keys[i]} IS NOT NULL` : `${quote(this.set.time!.key)} IS NOT NULL`));
    return this.run(
      `SELECT ${keys.map((k, i) => `${k} AS ${quote(names[i])}`).join(", ")}, ${metrics.map((m) => `${m.sql} AS ${quote(m.label)}`).join(", ")}${this.from()}${this.whereSql(spans, [...extra, ...known])}\nGROUP BY ${keys.join(", ")}${having}${tail}`,
    ).filter((r) => metrics.some((m) => r[m.label] !== null));
  }
  private series(grain: Grain, metrics: Metric[], spans: Span[], extra: string[] = []): Row[] {
    const time = this.set.time!;
    return this.many([{ type: "time", grain, label: grain }], metrics, spans, `\nORDER BY ${time.type === "date" ? "1" : `MIN(${quote(time.key)})`}`, extra);
  }

  private scope(spans = this.plan.spans): string {
    const where = this.plan.where.filter((f) => !f.label.startsWith("not ")).map((f) => f.label);
    const without = this.plan.where.filter((f) => f.label.startsWith("not ")).map((f) => f.label.slice(4));
    const when = spans.length ? `${/^(since|after|before|until|from|the last)/.test(spans[0].label) ? (spans[0].label.startsWith("the last") ? " in " : " ") : /^\d{1,2} [A-Z]/.test(spans[0].label) ? " on " : " in "}${list(spans.map((s) => s.label))}` : "";
    return `${where.length ? ` for ${list(where)}` : ""}${without.length ? ` without ${list(without)}` : ""}${when}`;
  }
  private finish(message: string, rest: Partial<Answer> = {}): Answer {
    const notes = [...this.set.notes.slice(0, 1).filter(() => this.plan.intent === "quality"), ...this.plan.notes.filter((n) => !/^[!#]/.test(n)), ...(rest.limitations ?? [])];
    if (this.plan.unknown.length && this.plan.intent !== "help") notes.push(`I did not use: ${this.plan.unknown.map((w) => `"${w}"`).join(", ")}.`);
    return {
      currency: this.set.currency, reading: this.reading(), ...rest, message,
      sql: rest.sql ?? this.queries[0] ?? null, limitations: [...new Set(notes)], suggestions: this.next(),
    };
  }

  /** How the question was read, in a few short labels. */
  private reading(): string[] {
    const { metrics, groups, where, spans, intent, limit } = this.plan;
    if (["columns", "quality", "help"].includes(intent)) return [];
    return [
      ...metrics.map((m) => (m.how === "sum" ? totalOf(m.label) : m.label)),
      ...groups.map((g) => `by ${lower(this.groupName(g))}`),
      ...where.map((f) => `only ${f.label}`.replace(/^only not /, "without ")),
      ...spans.map((s) => s.label),
      ...(limit && intent === "rank" ? [`${this.plan.direction === "ASC" ? "lowest" : "top"} ${limit}`] : []),
    ];
  }
  private dimensions(max = 40): Column[] {
    return this.set.columns.filter((c) => c.role === "dimension" && c.distinct > 1 && c.distinct <= Math.max(max, 12) && c.distinct < this.set.rows.length * 0.6);
  }
  /** Questions that follow naturally from this one. */
  private next(): string[] {
    const { metrics, groups, intent, where, spans } = this.plan;
    const m = metrics.find((x) => x.how !== "avg") ?? mainMetric(this.set) ?? metrics[0];
    if (!m) return [];
    const name = lower(m.label);
    const free = this.dimensions().filter((d) => !groups.some((g) => g.type === "column" && g.column === d.name) && !where.some((f) => f.column === d.name));
    const out: string[] = [];
    const time = this.set.time;
    if (intent !== "why" && time && this.set.rows.length > 20 && free.length) out.push(`Why did ${name} change?`);
    for (const d of free.slice(0, 2)) out.push(`${m.label} by ${lower(d.label)}`);
    if (time && intent !== "trend" && !groups.some((g) => g.type === "time")) out.push(`Show ${name} by ${time.grain}`);
    if (time && intent !== "forecast") out.push(`Forecast ${name}`);
    if (intent === "help" || intent === "overview" || out.length < 3) out.push("Give me an overview");
    if (ratioMetrics(this.set).length > 1 && intent !== "ratios" && !spans.length) out.push("Show all ratios");
    return [...new Set(out)].slice(0, 5);
  }

  answer(): Answer {
    const { plan } = this;
    const stop = plan.notes.find((n) => n.startsWith("!"));
    if (stop && !plan.metrics.length) return this.finish(stop.slice(1), { reading: [], sql: null });
    if (stop && ratioMetrics(this.set).length === 0 && plan.metrics.length === 0) return this.finish(stop.slice(1), { reading: [], sql: null });
    if (plan.intent === "help") return this.help();
    if (plan.intent === "columns") return this.columns();
    if (plan.intent === "quality") return this.quality();

    const rows = Number(this.session.run(`SELECT COUNT(*) AS n${this.from()}${this.whereSql(plan.spans)}`)[0].n);
    if (!rows) return this.nothing();

    if (stop) return this.finish(stop.slice(1), { reading: [], sql: null });
    switch (plan.intent) {
      case "overview": return this.overview();
      case "rows": return this.rowsOf();
      case "ratios": return this.ratios();
      case "why": return this.why();
      case "relate": return this.relate();
      case "outliers": return this.outliers();
      case "spread": return this.spread();
      case "forecast": return this.future();
      case "pareto": return this.pareto();
      case "growth": return this.growth();
      case "cagr": return this.cagr();
      case "compare": return this.compare();
      case "share": return this.share();
      case "rank": return this.rank();
      case "trend": case "running": return this.trend();
      default: return this.value();
    }
  }

  private nothing(): Answer {
    const time = this.set.time;
    const between = time ? ` The file covers ${periodName(time.first, time.type === "date" ? (time.grain === "month" ? "day" : time.grain) : time.grain)} to ${periodName(time.last, time.grain)}.` : "";
    const outside = this.plan.spans.length && time && time.type !== "order";
    return this.finish(outside ? `There is no data${this.scope()}.${between}` : `No rows match${this.scope()}.`, { sql: null });
  }

  private help(): Answer {
    const measures = this.set.columns.filter((c) => c.role === "measure").slice(0, 6).map((c) => c.label);
    const groups = this.dimensions().slice(0, 4).map((c) => lower(c.label));
    return this.finish(`I could not connect that to this file. You can ask about ${list(measures)}${groups.length ? `, grouped by ${list(groups)}` : ""}${this.set.time ? `, over ${this.set.time.grain}s` : ""}.`, { sql: null });
  }

  private value(): Answer {
    const { plan } = this;
    if (plan.groups.length) return this.table();
    if (plan.spans.length > 1) return this.compare();
    const time = this.set.time;
    const [m] = plan.metrics;
    // One figure a year and no year asked: show them all.
    const perPeriod = time && !this.daily() && this.set.rows.length <= 60 && new Set(this.set.rows.map((r) => r[time.key])).size === this.set.rows.length;
    const column = this.set.columns.find((c) => c.name === m.column);
    if (time && column?.balance && !plan.spans.length && time.type !== "order") {
      const at = time.type === "date" ? startOf(String(time.last), time.grain) : Number(time.last);
      const span: Span = typeof at === "string" ? { label: nameOf(at, time.grain), from: at, to: shift(at, time.grain, 1) } : { label: String(at), from: at, to: at + 1 };
      plan.spans = [span];
      plan.notes.push(`${m.label} is a balance, so this is the latest ${time.grain} and not a sum of all ${time.grain}s.`);
    } else if (perPeriod && !plan.spans.length && !plan.where.length && !/\b(total|sum|overall|average|avg|mean|median|kul)\b/.test(this.asked)) return this.trend();
    const values = plan.metrics.map((x) => this.one(x, plan.spans));
    if (values.every((v) => v === null)) return this.finish(`${m.label} has no numbers${this.scope()}.`);
    const verb = (x: Metric) => (x.how === "sum" && !/^total /i.test(x.label) ? totalOf(x.label) : x.label);
    let message = plan.metrics.map((x, i) => (values[i] === null ? "" : `${verb(x)}${i === 0 ? this.scope() : ""} ${i === 0 ? "is" : "is"} ${this.money(values[i]!, x)}.`)).filter(Boolean).join(" ");
    const kpis: KPICard[] = [];
    const visualizations: Visualization[] = [];
    if (plan.spans.length === 1 && time && time.type !== "order" && !/^(since|after|before|until)/.test(plan.spans[0].label)) {
      const before = previous(time, plan.spans[0]);
      const begins = time.type === "date" ? startOf(String(time.first), "month") : time.first;
      const old = before.from >= begins ? this.one(m, [before]) : null;
      if (old && values[0] !== null) {
        const change = (100 * (values[0] - old)) / Math.abs(old);
        message += m.kind === "percent"
          ? ` It was ${this.money(old, m)} in ${before.label}.`
          : Math.abs(change) < 0.05 ? ` That is the same as ${before.label}.` : ` That is ${this.percent(change)} ${change > 0 ? "more" : "less"} than ${before.label} (${this.money(old, m)}).`;
      }
    } else if (m.additive && plan.where.length && !plan.spans.length) {
      const everything = this.session.run(`SELECT ${m.sql} AS v${this.from()}`)[0].v;
      if (typeof everything === "number" && everything > 0 && values[0]! < everything) message += ` That is ${this.percent((100 * values[0]!) / everything)} of the total.`;
    }
    const inside = plan.spans.length ? grainOf(plan.spans[0]) : null;
    if (time && m.how !== "median") {
      const grain: Grain = inside === "month" ? "day" : time.grain;
      const points = grain === "day" && !this.daily() ? [] : this.series(grain, [m], plan.spans);
      this.queries = this.queries.filter((q) => !/GROUP BY/.test(q));
      if (points.length > 1) visualizations.push(this.chart(points, `${m.label} by ${grain}`, [m], "line", grain));
    }
    return this.finish(message, { value: values[0] ?? undefined, table: [Object.fromEntries(plan.metrics.map((x, i) => [x.label, values[i] === null ? "" : tidy(values[i]!)]))], kpis, visualizations });
  }
  private daily = () => this.set.time?.type === "date" && this.set.rows.some((r) => typeof r[this.set.time!.key] === "string" && !String(r[this.set.time!.key]).endsWith("-01"));

  /** Totals per group, or per group and period. */
  private table(): Answer {
    const { plan } = this;
    const [first, second] = plan.groups;
    const [m] = plan.metrics;
    if (first.type === "time" && !second && !plan.having.length) return this.trend();
    if (second) return this.cross(first, second);
    const points = this.many([first], plan.metrics, plan.spans, `\nORDER BY ${quote(m.label)} ${plan.direction}${plan.limit ? `\nLIMIT ${plan.limit}` : ""}`);
    if (!points.length) return this.finish(`No ${plural(lower(this.groupName(first)))} match${this.scope()}.`);
    const name = this.groupName(first);
    const total = points.reduce((s, p) => s + (Number(p[m.label]) || 0), 0);
    const [top, low] = [points[0], points[points.length - 1]];
    const v = (p: Row, x = m) => this.money(Number(p[x.label]) || 0, x);
    if (first.type === "time") for (const p of points) p[name] = periodName(p[name], first.grain);
    let message: string;
    if (plan.having.length) message = `${points.length} ${points.length === 1 ? lower(name) : plural(lower(name))} match${points.length === 1 ? "es" : ""}${this.scope()}: ${points.length > 5 ? `${points.slice(0, 5).map((p) => `${p[name]} (${v(p)})`).join(", ")} and ${points.length - 5} more` : list(points.map((p) => `${p[name]} (${v(p)})`))}.`;
    else if (points.length === 1) message = `${m.label} for ${top[name]}${this.scope(plan.spans).replace(/ for [^,]*(?= in |$)/, "")} is ${v(top)}.`;
    else {
      const share = m.additive && total > 0 && points.length > 2 && !plan.limit ? `, ${this.percent((100 * Number(top[m.label])) / total)} of the total` : "";
      message = plan.direction === "DESC" ? `${top[name]} has the most${this.scope()}: ${lower(m.label)} of ${v(top)}${share}.` : `${top[name]} has the least${this.scope()}: ${lower(m.label)} of ${v(top)}.`;
      if (points.length > 2 && plan.direction === "DESC") message += ` ${points[1][name]} is next with ${v(points[1])}, and ${low[name]} is last with ${v(low)}.`;
    }
    return this.finish(message, { value: Number(top[m.label]), table: this.clean(points), visualizations: points.length > 1 ? [this.chart(points.slice(0, 20), `${list(plan.metrics.map((x) => x.label))} by ${lower(name)}`, plan.metrics, "bar")] : [] });
  }

  private cross(a: Group, b: Group): Answer {
    const { plan } = this;
    const [m] = plan.metrics;
    const [rowName, colName] = [this.groupName(a), this.groupName(b)];
    const time = a.type === "time";
    const points = this.many([a, b], [m], plan.spans, `\nORDER BY ${time ? "1, " : ""}3 DESC`);
    const totals = new Map<string, number>();
    for (const p of points) totals.set(String(p[colName]), (totals.get(String(p[colName])) ?? 0) + Number(p[m.label]));
    const shown = [...totals].sort((x, y) => y[1] - x[1]).slice(0, 6).map(([k]) => k);
    const table = new Map<string, DataRow>();
    for (const p of points) {
      const key = String(p[rowName]);
      const row = table.get(key) ?? { [rowName]: time ? periodName(key, a.grain) : key };
      if (shown.includes(String(p[colName]))) row[String(p[colName])] = tidy(Number(p[m.label]) || 0);
      table.set(key, row);
    }
    const wide = [...table.values()];
    const best = [...points].sort((x, y) => Number(y[m.label]) - Number(x[m.label]))[0];
    const more = totals.size > shown.length ? ` The ${shown.length} largest of ${totals.size} are shown.` : "";
    return this.finish(`${best[colName]} ${time ? `in ${periodName(best[rowName], a.grain)}` : `and ${best[rowName]} together`} had the highest ${lower(m.label)}${this.scope()}: ${this.money(Number(best[m.label]), m)}.${more}`, {
      value: Number(best[m.label]), table: wide,
      visualizations: [{
        viz_type: time ? "multi_line" : "stacked_bar", title: `${m.label} by ${lower(rowName)} and ${lower(colName)}`, value_format: m.kind, currency: this.set.currency, show_legend: true,
        data: wide.slice(0, 60).map((r) => ({ name: r[rowName], ...Object.fromEntries(shown.map((s) => [s, r[s] ?? 0])) })),
      }],
    });
  }

  /** The best one inside every group, with a window function. */
  private topEach(each: Group): Answer {
    const { plan } = this;
    const [m] = plan.metrics;
    const [inner] = plan.groups;
    const [outer, name] = [this.groupName(each), this.groupName(inner)];
    const n = plan.limit ?? 1;
    const [a, b] = [this.groupSql(each), this.groupSql(inner)];
    const rows = this.run(`SELECT ${quote(outer)}, ${quote(name)}, ${quote(m.label)}\nFROM (\n  SELECT ${a} AS ${quote(outer)}, ${b} AS ${quote(name)}, ${m.sql} AS ${quote(m.label)},\n    ROW_NUMBER() OVER (PARTITION BY ${a} ORDER BY ${m.sql} ${plan.direction}) AS place${this.from().replace("\n", "\n  ")}${this.whereSql(plan.spans, [`${b} IS NOT NULL`])}\n  GROUP BY ${a}, ${b}\n)\nWHERE place <= ${n}\nORDER BY 1, place`);
    const grain = each.type === "time" ? each.grain : undefined;
    const first = rows.filter((r, i) => i === 0 || r[outer] !== rows[i - 1][outer]);
    const same = new Set(first.map((r) => r[name])).size === 1;
    const text = same
      ? `${first[0][name]} is first in every ${lower(outer)}${this.scope()}.`
      : `${first.slice(0, 6).map((r) => `${grain ? periodName(r[outer], grain) : r[outer]}: ${r[name]} (${this.money(Number(r[m.label]), m)})`).join(", ")}${first.length > 6 ? ` and ${first.length - 6} more` : ""}.`;
    return this.finish(text, { value: Number(first[0][m.label]), table: this.clean(rows, grain) });
  }

  private rank(): Answer {
    const { plan } = this;
    if (plan.each && plan.groups.length) return this.topEach(plan.each);
    const [m] = plan.metrics;
    const word = plan.direction === "DESC" ? "highest" : "lowest";
    const time = this.set.time;
    const simple = m.how === "sum" || m.how === "avg";
    if (!plan.groups.length) {
      const perPeriod = time && !this.daily() && new Set(this.set.rows.map((r) => r[time.key])).size === this.set.rows.length && this.set.rows.length <= 60;
      if (perPeriod || (!simple && time)) plan.groups = [{ type: "time", grain: time!.grain, label: time!.grain }];
      else if (m.column && simple) {
        const n = plan.limit ?? 1;
        const rows = this.run(`SELECT *${this.from()}${this.whereSql(plan.spans, [`${quote(m.column)} IS NOT NULL`])}\nORDER BY ${quote(m.column)} ${plan.direction}\nLIMIT ${n}`);
        const about = this.set.columns.filter((c) => c.role !== "measure" && c.name !== m.column).slice(0, 4).map((c) => rows[0][c.name]).filter((v) => v !== null);
        const label = humanize(m.column);
        return this.finish(`The ${word} single ${lower(label)}${this.scope()} is ${this.money(Number(rows[0][m.column]), m)}${about.length ? ` (${about.map((v) => periodName(v, "day")).join(", ")})` : ""}.`, { value: Number(rows[0][m.column]), table: this.clean(rows) });
      }
    }
    const [g, second] = plan.groups;
    if (!g) return this.value();
    if (second && g.type === "time") plan.groups = [second];
    const group = plan.groups[0];
    const nth = Number(plan.notes.find((n) => /^#\d/.test(n))?.slice(1) ?? 0);
    const n = nth || plan.limit || 1;
    const name = this.groupName(group);
    const grain = group.type === "time" ? group.grain : null;
    const all = this.many([group], plan.metrics, plan.spans, `\nORDER BY ${quote(m.label)} ${plan.direction}`);
    if (!all.length) return this.nothing();
    const sql = `${this.queries[this.queries.length - 1]}\nLIMIT ${nth ? `1 OFFSET ${nth - 1}` : n}`;
    const best = nth ? all.slice(nth - 1, nth) : all.slice(0, n);
    if (!best.length) return this.finish(`There are only ${all.length} ${plural(lower(name))}.`);
    const label = (p: Row) => (grain ? periodName(p[name], grain) : String(p[name]));
    const total = all.reduce((s, p) => s + (Number(p[m.label]) || 0), 0);
    const share = m.additive && total > 0 && best.length < all.length && plan.direction === "DESC" ? (100 * best.reduce((s, p) => s + Number(p[m.label]), 0)) / total : 0;
    const v = (p: Row) => this.money(Number(p[m.label]) || 0, m);
    let message = best.length === 1
      ? `${label(best[0])} had the ${nth ? `${["", "", "second", "third", "fourth", "fifth"][nth]} ` : ""}${word} ${lower(m.label)}${this.scope()}: ${v(best[0])}${share && !nth ? `, ${this.percent(share)} of the total` : ""}.`
      : `The ${word} ${best.length} by ${lower(m.label)}${this.scope()} are ${list(best.map((p) => `${label(p)} (${v(p)})`))}.${share ? ` Together they make ${this.percent(share)} of the total.` : ""}`;
    if (best.length === 1 && !nth && all.length > 1) message += ` ${label(all[1])} came next with ${v(all[1])}.`;
    const chart = grain ? this.series(grain, [m], plan.spans) : all.slice(0, 20);
    return this.finish(message, { value: Number(best[0][m.label]), sql, table: this.clean(best, grain ?? undefined), visualizations: all.length > 1 ? [this.chart(chart, `${m.label} by ${lower(name)}`, [m], grain && grain !== "weekday" ? "line" : "bar", grain ?? undefined)] : [] });
  }

  private grain(): Grain {
    const g = this.plan.groups.find((x) => x.type === "time");
    return g?.type === "time" ? g.grain : (this.set.time?.grain ?? "month");
  }

  private trend(): Answer {
    const { plan } = this;
    if (!this.set.time) return this.finish(`This file has no date or year column, so there is no trend to show.`, { sql: null });
    const other = plan.groups.find((g) => g.type === "column");
    const grain = this.grain();
    if (other && plan.intent !== "running") return this.cross({ type: "time", grain, label: grain }, other);
    const [m] = plan.metrics;
    let points = this.series(grain, plan.metrics, plan.spans).filter((p) => p[m.label] !== null);
    if (!points.length) return this.nothing();
    const name = this.groupName({ type: "time", grain, label: grain });
    const label = (p: Row) => periodName(p[name], grain);
    if (plan.intent === "running") {
      let sum = 0;
      const title = `Running ${lower(m.label)}`;
      points = points.map((p) => ({ [name]: p[name], [title]: tidy((sum += Number(p[m.label]))) }));
      const metric = { ...m, label: title };
      return this.finish(`${upper(lower(m.label))} adds up to ${this.money(sum, m)} by ${label(points[points.length - 1])}${this.scope([])}.`, { value: sum, table: this.clean(points, grain), visualizations: [this.chart(points, title, [metric], "line", grain)] });
    }
    if (grain === "weekday") {
      const best = [...points].sort((a, b) => Number(b[m.label]) - Number(a[m.label]))[0];
      return this.finish(`${label(best)} is the strongest day${this.scope()}, with ${lower(m.label)} of ${this.money(Number(best[m.label]), m)}.`, { value: Number(best[m.label]), table: this.clean(points, grain), visualizations: [this.chart(points, `${m.label} by weekday`, [m], "bar", grain)] });
    }
    const whole = this.set.time.partial && grain === "month" && !plan.spans.length && points.length > 3 ? points.slice(0, -1) : points;
    const [first, last] = [whole[0], whole[whole.length - 1]];
    const parts = plan.metrics.map((x) => {
      const [a, b] = [Number(first[x.label]), Number(last[x.label])];
      if (first === last) return `${x.label}${this.scope()} is ${this.money(a, x)}.`;
      const change = a ? (100 * (b - a)) / Math.abs(a) : 0;
      return `${x.label}${plan.where.length ? this.scope([]) : ""} went from ${this.money(a, x)} in ${label(first)} to ${this.money(b, x)} in ${label(last)}${x.kind === "percent" || !a ? "" : Math.abs(change) < 0.05 ? ", unchanged" : `, ${change > 0 ? "up" : "down"} ${this.percent(change)}`}.`;
    });
    if (whole.length > 3 && plan.metrics.length === 1) {
      const sorted = [...whole].sort((a, b) => Number(b[m.label]) - Number(a[m.label]));
      parts.push(`The best ${grain} was ${label(sorted[0])} (${this.money(Number(sorted[0][m.label]), m)}) and the weakest was ${label(sorted[sorted.length - 1])} (${this.money(Number(sorted[sorted.length - 1][m.label]), m)}).`);
    }
    const limitations = whole === points ? [] : [`${label(points[points.length - 1])} is not complete, so it is left out of the comparison.`];
    return this.finish(parts.join(" "), { value: Number(last[m.label]), table: this.clean(points, grain), limitations, visualizations: points.length > 1 ? [this.chart(points, `${list(plan.metrics.map((x) => x.label))} by ${lower(name)}`, plan.metrics, "line", grain)] : [] });
  }

  /** The two periods a question about change is really about. */
  private pair(): [Span, Span] | null {
    const time = this.set.time;
    const { spans } = this.plan;
    if (!time || time.type === "order") return null;
    if (spans.length >= 2) return [spans[0], spans[spans.length - 1]];
    if (spans.length === 1) {
      const before = previous(time, spans[0]);
      return before.from >= (time.type === "date" ? startOf(String(time.first), "month") : time.first) ? [before, spans[0]] : null;
    }
    if (time.type === "year") {
      const last = Number(time.last);
      return Number(time.first) < last ? [{ label: String(last - 1), from: last - 1, to: last }, { label: String(last), from: last, to: last + 1 }] : null;
    }
    const grain = this.plan.groups.find((g) => g.type === "time")?.type === "time" ? this.grain() : time.grain;
    const use = grain === "weekday" ? "month" : grain;
    let end = startOf(String(time.last), use);
    if (time.partial && use === "month") end = shift(end, use, -1);
    const start = shift(end, use, -1);
    if (start < startOf(String(time.first), use)) return null;
    return [{ label: nameOf(start, use), from: start, to: end }, { label: nameOf(end, use), from: end, to: shift(end, use, 1) }];
  }

  private growth(): Answer {
    const { plan } = this;
    const [m] = plan.metrics;
    if (!this.set.time) return this.finish("This file has no date or year column, so growth cannot be worked out.", { sql: null });
    const group = plan.groups.find((g) => g.type === "column");
    if (group) return this.changeBy(group);
    if (plan.spans.length === 2) return this.compare();
    const grain = this.grain();
    const span = plan.spans[0];
    if (plan.metrics.length > 1) return this.race();
    if (span && grainOf(span) && this.set.time.type !== "order" && (grainOf(span) === grain || !plan.groups.length)) {
      const before = previous(this.set.time, span);
      const [now, old] = [this.one(m, [span]), this.one(m, [before])];
      if (now === null || old === null) return this.finish(`Growth needs an earlier period to compare with, and there is no data for ${before.label}.`);
      return this.moved(m, before, span, old, now);
    }
    const all = this.series(grain, [m], span ? [span] : []).filter((p) => p[m.label] !== null);
    const name = this.groupName({ type: "time", grain, label: grain });
    const partial = this.set.time.partial && grain === "month" && !span;
    const points = partial ? all.slice(0, -1) : all;
    if (points.length < 2) return this.finish("Growth needs at least two periods, and this has one.");
    const grown = points.slice(1).map((p, i) => {
      const old = Number(points[i][m.label]);
      return { [name]: p[name], [m.label]: tidy(Number(p[m.label])), Growth: old ? Math.round((1000 * (Number(p[m.label]) - old)) / Math.abs(old)) / 10 : 0 };
    });
    const last = grown[grown.length - 1];
    const label = (p: Row) => periodName(p[name], grain);
    const sorted = [...grown].sort((a, b) => Number(b.Growth) - Number(a.Growth));
    const change = Number(last.Growth);
    let message = `${m.label}${this.scope()} ${change >= 0 ? "grew" : "fell"} ${this.percent(change)} in ${label(last)} compared with ${label(points[points.length - 2])}.`;
    if (grown.length > 2) message += ` The strongest ${grain} was ${label(sorted[0])} (${Number(sorted[0].Growth) > 0 ? "+" : ""}${sorted[0].Growth}%) and the weakest was ${label(sorted[sorted.length - 1])} (${sorted[sorted.length - 1].Growth}%).`;
    const growth: Metric = { label: "Growth", sql: "", kind: "percent", additive: false, how: "ratio" };
    return this.finish(message, { value: change, table: this.clean(grown, grain), limitations: partial ? [`${periodName(all[all.length - 1][name], grain)} is not complete, so it is left out.`] : [], visualizations: grown.length > 1 ? [this.chart(grown, `${m.label} growth by ${grain}`, [growth], "bar", grain)] : [] });
  }

  /** Did expenses grow faster than revenue? */
  private race(): Answer {
    const pair = this.longPair();
    if (!pair) return this.finish("There is no earlier period to compare with.", { sql: null });
    const [a, b] = pair;
    const rows = this.plan.metrics.map((m) => {
      const [old, now] = [this.one(m, [a]) ?? 0, this.one(m, [b]) ?? 0];
      return { m, old, now, rate: old ? (100 * (now - old)) / Math.abs(old) : 0 };
    }).sort((x, y) => y.rate - x.rate);
    const word = (r: number) => `${r >= 0 ? "grew" : "fell"} ${this.percent(r)}`;
    const table = rows.map((r) => ({ Figure: r.m.label, [a.label]: tidy(r.old), [b.label]: tidy(r.now), Growth: Math.round(r.rate * 10) / 10 }));
    const growth: Metric = { label: "Growth", sql: "", kind: "percent", additive: false, how: "ratio" };
    return this.finish(`${rows[0].m.label} grew faster: it ${word(rows[0].rate)} from ${a.label} to ${b.label}, while ${list(rows.slice(1).map((r) => `${lower(r.m.label)} ${word(r.rate)}`))}.`, {
      value: rows[0].rate, table, visualizations: [this.chart(table.map((r) => ({ Figure: r.Figure, Growth: r.Growth })), `Growth, ${a.label} to ${b.label}`, [growth], "bar")],
    });
  }

  private moved(m: Metric, a: Span, b: Span, old: number, now: number): Answer {
    const change = old ? (100 * (now - old)) / Math.abs(old) : 0;
    const text = m.kind === "percent"
      ? `${m.label}${this.scope([])} went from ${this.money(old, m)} in ${a.label} to ${this.money(now, m)} in ${b.label}.`
      : `${m.label}${this.scope([])} ${Math.abs(change) < 0.05 ? "stayed the same" : change > 0 ? "grew" : "fell"} ${Math.abs(change) < 0.05 ? "" : `${this.percent(change)} `}from ${a.label} to ${b.label}: ${this.money(old, m)} to ${this.money(now, m)}, a difference of ${this.money(Math.abs(now - old), m)}.`;
    const table = [{ Period: a.label, [m.label]: tidy(old) }, { Period: b.label, [m.label]: tidy(now) }];
    return this.finish(text, { value: m.kind === "percent" ? now - old : change, table, visualizations: [this.chart(table, `${m.label}: ${a.label} and ${b.label}`, [m], "bar")] });
  }

  /** Which region grew the most? */
  private changeBy(group: Group): Answer {
    const { plan } = this;
    const [m] = plan.metrics;
    const pair = this.longPair();
    if (!pair) return this.finish("There is no earlier period to compare with.", { sql: null });
    const [a, b] = pair;
    const name = this.groupName(group);
    const rows = this.between(group, m, a, b).filter((r) => r.old > 0);
    if (!rows.length) return this.finish(`There are no figures for both ${a.label} and ${b.label}.`);
    const down = plan.direction === "ASC";
    const rate = (r: { old: number; now: number }) => (100 * (r.now - r.old)) / r.old;
    rows.sort((x, y) => (rate(y) - rate(x)) * (down ? -1 : 1));
    const top = rows[0];
    const table = rows.slice(0, plan.limit ?? 30).map((r) => ({ [name]: r.name, [a.label]: tidy(r.old), [b.label]: tidy(r.now), Growth: Math.round(rate(r) * 10) / 10 }));
    const growth: Metric = { label: "Growth", sql: "", kind: "percent", additive: false, how: "ratio" };
    const g = rate(top);
    const message = `${top.name} ${g >= 0 ? "grew" : "fell"} the most${down && g >= 0 ? " slowly" : ""} in ${lower(m.label)}, ${g >= 0 ? "up" : "down"} ${this.percent(g)} from ${a.label} to ${b.label} (${this.money(top.old, m)} to ${this.money(top.now, m)}).`.replace("grew the most slowly", "grew the least");
    return this.finish(rows.length > 1 ? `${message} ${rows[rows.length - 1].name} was at the other end with ${rate(rows[rows.length - 1]) > 0 ? "+" : "-"}${this.percent(rate(rows[rows.length - 1]))}.` : message, {
      value: g, table, visualizations: rows.length > 1 ? [this.chart(table.map((r) => ({ [name]: r[name], Growth: r.Growth })), `Growth in ${lower(m.label)}, ${a.label} to ${b.label}`, [growth], "bar")] : [],
    });
  }
  /** Whole years when there are two of them, otherwise the usual pair. */
  private longPair(): [Span, Span] | null {
    const time = this.set.time;
    if (!this.plan.spans.length && time?.type === "date") {
      const full = Number(String(time.last).slice(0, 4)) - (String(time.last).slice(5, 7) === "12" ? 0 : 1);
      const span = (y: number): Span => ({ label: String(y), from: `${y}-01-01`, to: `${y + 1}-01-01` });
      if (String(time.first) <= `${full - 1}-02-01`) return [span(full - 1), span(full)];
    }
    return this.pair();
  }
  private between(group: Group, m: Metric, a: Span, b: Span, extra: string[] = []) {
    const name = this.groupName(group);
    const read = (span: Span) => new Map(this.many([group], [m], [span], "", extra).map((r) => [String(r[name]), Number(r[m.label]) || 0]));
    const [old, now] = [read(a), read(b)];
    return [...new Set([...old.keys(), ...now.keys()])].map((key) => ({ name: key, old: old.get(key) ?? 0, now: now.get(key) ?? 0 }));
  }

  private compare(): Answer {
    const { plan } = this;
    const [m] = plan.metrics;
    if (plan.spans.length > 2) {
      const table = plan.spans.map((s) => ({ Period: s.label, ...Object.fromEntries(plan.metrics.map((x) => [x.label, tidy(this.one(x, [s]) ?? 0)])) }));
      const best = [...table].sort((a, b) => Number((b as Row)[m.label]) - Number((a as Row)[m.label]))[0] as Row;
      return this.finish(`${best.Period} was the highest, with ${lower(m.label)} of ${this.money(Number(best[m.label]), m)}.`, { value: Number(best[m.label]), table, visualizations: [this.chart(table, m.label, plan.metrics, "bar")] });
    }
    if (plan.spans.length === 2) {
      const [a, b] = plan.spans;
      const group = plan.groups.find((g) => g.type === "column");
      if (group) return this.changeBy(group);
      if (plan.metrics.length === 1) {
        const [old, now] = [this.one(m, [a]), this.one(m, [b])];
        if (old === null || now === null) return this.finish(`There is no data for ${old === null ? a.label : b.label}.`);
        return this.moved(m, a, b, old, now);
      }
      const table = plan.metrics.map((x) => ({ Metric: x.label, [a.label]: tidy(this.one(x, [a]) ?? 0), [b.label]: tidy(this.one(x, [b]) ?? 0) }));
      return this.finish(plan.metrics.map((x, i) => `${x.label}: ${this.money(Number(table[i][a.label]), x)} in ${a.label}, ${this.money(Number(table[i][b.label]), x)} in ${b.label}.`).join(" "), { table });
    }
    const named = plan.where.find((f) => (f.values?.length ?? 0) > 1);
    if (!plan.groups.length && named) plan.groups = [{ type: "column", column: named.column, label: named.column }];
    if (named && plan.groups.length === 1 && plan.groups[0].type === "column") {
      const name = this.groupName(plan.groups[0]);
      const points = this.many(plan.groups, plan.metrics, plan.spans, `\nORDER BY ${quote(m.label)} DESC`);
      if (points.length > 1) {
        const [x, y] = points;
        const [p, q] = [Number(x[m.label]), Number(y[m.label])];
        const gap = q ? (100 * (p - q)) / Math.abs(q) : 0;
        const rest = points.slice(2).map((r) => ` ${r[name]} has ${this.money(Number(r[m.label]), m)}.`).join("");
        return this.finish(`${x[name]} is ahead of ${y[name]}${this.scope().replace(/ for .*?(?= in |$)/, "")}: ${lower(m.label)} of ${this.money(p, m)} against ${this.money(q, m)}, ${this.percent(gap)} more.${rest}`, { value: p, table: this.clean(points), visualizations: [this.chart(points, `${m.label} by ${lower(name)}`, plan.metrics, "bar")] });
      }
    }
    if (plan.groups.length) return this.table();
    if (this.set.time) return this.trend();
    return this.value();
  }

  private share(): Answer {
    const { plan } = this;
    const [m] = plan.metrics;
    const time = this.set.time;
    if (!plan.groups.length && plan.where.length) {
      const part = this.one(m, plan.spans);
      const all = this.session.run(`SELECT ${m.sql} AS v${this.from()}${plan.spans.length ? `\nWHERE ${plan.spans.map((s) => spanSql(time!, s)).join(" OR ")}` : ""}`)[0].v;
      if (part === null || !all) return this.nothing();
      const pct = (100 * part) / Number(all);
      return this.finish(`${list(plan.where.map((f) => f.label))} made ${this.percent(pct)} of ${lower(m.label)}${this.scope().replace(/^ for .*?(?= in |$)/, "")}: ${this.money(part, m)} out of ${this.money(Number(all), m)}.`, {
        value: pct, table: [{ Part: list(plan.where.map((f) => f.label)), [m.label]: tidy(part), "Share %": Math.round(pct * 10) / 10 }],
        visualizations: [{ viz_type: "pie", title: `Share of ${lower(m.label)}`, value_format: m.kind, currency: this.set.currency, data: [{ name: list(plan.where.map((f) => f.label)), value: tidy(part) }, { name: "Everything else", value: tidy(Number(all) - part) }] }],
      });
    }
    if (plan.metrics.length === 2 && !plan.groups.length) {
      const [a, b] = plan.metrics.map((x) => this.one(x, plan.spans));
      if (a !== null && b) return this.finish(`${plan.metrics[0].label} is ${this.percent((100 * a) / b)} of ${lower(plan.metrics[1].label)}${this.scope()} (${this.money(a, m)} of ${this.money(b, plan.metrics[1])}).`, { value: (100 * a) / b, table: [{ [m.label]: tidy(a), [plan.metrics[1].label]: tidy(b), "Share %": Math.round((1000 * a) / b) / 10 }] });
    }
    if (!plan.groups.length) {
      const d = this.dimensions(12)[0];
      if (!d) return this.value();
      plan.groups = [{ type: "column", column: d.name, label: d.label }];
    }
    const [g] = plan.groups;
    const name = this.groupName(g);
    const grain = g.type === "time" ? g.grain : undefined;
    const points = this.many([g], [m], plan.spans, `\nORDER BY 2 DESC`);
    const total = points.reduce((s, p) => s + (Number(p[m.label]) || 0), 0);
    if (!total) return this.nothing();
    const table = points.map((p) => ({ [name]: grain ? periodName(p[name], grain) : p[name], [m.label]: tidy(Number(p[m.label])), "Share %": Math.round((1000 * Number(p[m.label])) / total) / 10 }));
    const shown = table.slice(0, 7);
    const rest = table.slice(7).reduce((s, r) => s + Number((r as Row)[m.label]), 0);
    return this.finish(`${list(table.slice(0, 3).map((r) => `${(r as Row)[name]} (${r["Share %"]}%)`))} ${table.length > 1 ? "have the largest shares" : "has all"} of ${lower(m.label)}${this.scope()}.`, {
      value: Number(table[0]["Share %"]), table: table as DataRow[],
      visualizations: [{ viz_type: "pie", title: `Share of ${lower(m.label)} by ${lower(name)}`, value_format: m.kind, currency: this.set.currency, data: [...shown.map((r) => ({ name: (r as Row)[name], value: (r as Row)[m.label] })), ...(rest ? [{ name: "Others", value: tidy(rest) }] : [])] }],
    });
  }

  private cagr(): Answer {
    const { plan } = this;
    const [m] = plan.metrics;
    if (!this.set.time) return this.finish("CAGR needs a year or date column.", { sql: null });
    const points = this.series("year", [m], plan.spans).filter((p) => Number(p[m.label]) > 0);
    const name = this.groupName({ type: "time", grain: "year", label: "year" });
    const year = (p: Row) => Number(String(p[name]).match(/\d{4}/)?.[0]);
    const [first, last] = [points[0], points[points.length - 1]];
    if (points.length < 2 || !year(last)) return this.finish("CAGR needs at least two different years with positive values.");
    const rate = 100 * ((Number(last[m.label]) / Number(first[m.label])) ** (1 / (year(last) - year(first))) - 1);
    return this.finish(`${m.label}${this.scope([])} grew ${this.percent(rate)} a year on average from ${year(first)} to ${year(last)} (compound growth), from ${this.money(Number(first[m.label]), m)} to ${this.money(Number(last[m.label]), m)}.`.replace(rate < 0 ? "grew" : "\u0000", "fell"), { value: rate, table: this.clean(points, "year"), visualizations: [this.chart(points, `${m.label} by year`, [m], "line", "year")] });
  }

  private future(): Answer {
    const { plan, set } = this;
    const [m] = plan.metrics;
    if (!set.time) return this.finish("A forecast needs a date or year column.", { sql: null });
    const grain = this.grain() === "weekday" ? "month" : this.grain();
    const name = this.groupName({ type: "time", grain, label: grain });
    let points = this.series(grain, [m], []).filter((p) => p[m.label] !== null);
    if (set.time.partial && grain === "month") points = points.slice(0, -1);
    if (points.length < 3) return this.finish(`A forecast needs at least 3 ${grain}s. This has ${points.length}.`);
    const f = forecast(points.map((p) => Number(p[m.label])), plan.horizon, { month: 12, quarter: 4, day: 7, week: 52, year: 1, weekday: 1 }[grain]);
    const last = String(points[points.length - 1][name]);
    const ahead = (i: number) => {
      if (set.time!.type === "date") {
        const from = grain === "quarter" ? `${last.slice(0, 4)}-${String((Number(last.slice(-1)) - 1) * 3 + 1).padStart(2, "0")}-01` : grain === "year" ? `${last}-01-01` : last.length === 7 ? `${last}-01` : last;
        return nameOf(shift(from, grain, i + 1), grain);
      }
      const y = last.match(/(19|20)\d{2}/)?.[0];
      return y ? String(Number(y) + i + 1) : `Next ${i + 1}`;
    };
    const known = points.slice(-36).map((p) => ({ name: periodName(p[name], grain), [m.label]: tidy(Number(p[m.label])) }) as DataRow);
    known[known.length - 1].Forecast = known[known.length - 1][m.label];
    const next = f.values.map((v, i) => ({ name: ahead(i), Forecast: tidy(v), Low: tidy(f.low[i]), High: tidy(f.high[i]) }) as DataRow);
    const first = next[0];
    const total = f.values.reduce((a, b) => a + b, 0);
    const range = f.tested ? `, most likely between ${this.money(f.low[0], m)} and ${this.money(f.high[0], m)}` : "";
    const message = next.length === 1
      ? `${m.label}${this.scope([])} in ${first.name} should be about ${this.money(f.values[0], m)}${range}.`
      : `${m.label}${this.scope([])} should be about ${this.money(f.values[0], m)} in ${first.name} and ${this.money(f.values[next.length - 1], m)} in ${next[next.length - 1].name}${m.additive ? `, ${this.money(total, m)} in all` : ""}.`;
    return this.finish(message, {
      value: next.length === 1 ? f.values[0] : total, table: next.map(({ name: period, ...r }) => ({ [name]: period, ...r })),
      limitations: [f.tested ? `Method: ${f.method}. On the last ${f.tested} known ${grain}s it was off by ${this.percent(f.error!)} on average.` : `Method: ${f.method}. There is too little history to test it.`, "This is an estimate from past figures, not a promise."],
      visualizations: [{ viz_type: "multi_line", title: `${m.label} with forecast`, value_format: m.kind, currency: set.currency, show_legend: true, data: [...known, ...next.map((r) => ({ name: r.name, Forecast: r.Forecast }))] }],
    });
  }

  /** Finds what moved a figure: which groups, and whether it was more orders or bigger ones. */
  private why(): Answer {
    const { plan, set } = this;
    const m = plan.metrics.find((x) => x.additive) ?? plan.metrics[0];
    if (!set.time || set.time.type === "order") return this.finish("To explain a change I need a date or year column in the file.", { sql: null });
    let pair = this.pair();
    if (!plan.spans.length && set.time.type === "date") pair = this.biggest(m) ?? pair;
    if (!pair) return this.finish("There is no earlier period to compare with, so I cannot explain a change.", { sql: null });
    const [a, b] = pair;
    const [old, now] = [this.one(m, [a]) ?? 0, this.one(m, [b]) ?? 0];
    if (!old && !now) return this.nothing();
    const change = now - old;
    // The question may take for granted something that did not happen.
    const wrong = /\b(fell|fall|drop|declin|decreas|gir)/.test(this.asked) ? change > 0 : /\b(ros|rise|grew|grow|increas|jump|badh)/.test(this.asked) && change < 0;
    const base = `${wrong ? `${m.label} did not ${change > 0 ? "fall" : "rise"} then. ` : ""}${m.label}${this.scope([])} ${change >= 0 ? "rose" : "fell"} ${old ? `${this.percent((100 * change) / Math.abs(old))} ` : ""}from ${a.label} to ${b.label} (${this.money(old, m)} to ${this.money(now, m)}).`;
    const insights: Insight[] = [];
    const visualizations: Visualization[] = [];
    let table: DataRow[] = [];
    if (!m.additive) {
      return this.finish(`${base} ${m.label} is a rate, so I compared the figures behind it.`, { value: change, table: this.behind(a, b) });
    }

    const best = this.explain(m, a, b, []);
    let message = base;
    if (best) {
      const top = best.rows[0];
      const part = (100 * (top.now - top.old)) / change;
      message += ` ${top.name} explains most of it: ${lower(m.label)} there ${top.now >= top.old ? "rose" : "fell"} by ${this.money(Math.abs(top.now - top.old), m)}${part <= 100 ? `, ${this.percent(part)} of the change` : ", more than the whole change"}.`;
      const inner = this.explain(m, a, b, [`${quote(best.column.name)} = '${top.name.replace(/'/g, "''")}'`], best.column.name);
      if (inner && Math.abs(inner.rows[0].now - inner.rows[0].old) > Math.abs(top.now - top.old) * 0.4) {
        const i = inner.rows[0];
        insights.push({ insight_type: "comparison", title: `Inside ${top.name}`, content: `${i.name} moved the most: ${this.money(i.old, m)} to ${this.money(i.now, m)}.`, severity: "info" });
      }
      const against = best.rows.filter((r) => Math.sign(r.now - r.old) === -Math.sign(change)).sort((x, y) => Math.abs(y.now - y.old) - Math.abs(x.now - x.old))[0];
      if (against && Math.abs(against.now - against.old) > Math.abs(change) * 0.1) insights.push({ insight_type: "comparison", title: "Moving the other way", content: `${against.name} went ${against.now > against.old ? "up" : "down"} by ${this.money(Math.abs(against.now - against.old), m)}.`, severity: change < 0 ? "success" : "warning" });
      table = best.rows.slice(0, 12).map((r) => ({ [best.column.label]: r.name, [a.label]: tidy(r.old), [b.label]: tidy(r.now), Change: tidy(r.now - r.old) }));
      const metric: Metric = { ...m, label: "Change" };
      visualizations.push(this.chart(table.map((r) => ({ [best.column.label]: r[best.column.label], Change: r.Change })), `What changed, by ${lower(best.column.label)}`, [metric], "bar"));
    }
    if (m.column && set.rows.length > 30) {
      const id = set.columns.find((c) => c.role === "id" && c.distinct > set.rows.length * 0.3);
      const orders = countOf(set, id);
      const [n0, n1] = [this.one(orders, [a]) ?? 0, this.one(orders, [b]) ?? 0];
      if (n0 && n1) {
        const count = (100 * (n1 - n0)) / n0;
        const size = 100 * (now / n1 / (old / n0) - 1);
        const noun = id ? lower(orders.label.replace(/^Number of /, "")) : "rows";
        insights.unshift({ insight_type: "trend", title: Math.abs(count) > Math.abs(size) ? `Mostly ${count > 0 ? "more" : "fewer"} ${noun}` : `Mostly ${size > 0 ? "larger" : "smaller"} amounts per ${noun.replace(/s$/, "")}`, content: `The number of ${noun} went ${count >= 0 ? "up" : "down"} ${this.percent(count)} (${n0.toLocaleString("en-US")} to ${n1.toLocaleString("en-US")}), and ${lower(m.label)} per ${noun.replace(/s$/, "")} went ${size >= 0 ? "up" : "down"} ${this.percent(size)}.`, severity: change < 0 ? "warning" : "success" });
      }
    }
    return this.finish(message, { value: change, table: table.length ? table : this.behind(a, b), insights, visualizations, sql: this.queries.join(";\n\n"), limitations: ["This shows where the change happened. It cannot prove what caused it."] });
  }
  /** The largest move between two neighbouring periods, in the direction that was asked about. */
  private biggest(m: Metric): [Span, Span] | null {
    const time = this.set.time!;
    const grain = time.grain === "day" ? "week" : time.grain;
    let points = this.series(grain, [m], []);
    this.queries = [];
    if (time.partial) points = points.slice(0, -1);
    if (points.length < 2) return null;
    const name = this.groupName({ type: "time", grain, label: grain });
    const down = this.plan.direction === "ASC" || /\b(fell|fall|drop|declin|decreas|down|low)/.test(this.asked);
    const up = /\b(ros|rise|grew|grow|increas|up|high|jump|improv)/.test(this.asked);
    const moves = points.slice(1).map((p, i) => ({ at: i + 1, by: Number(p[m.label]) - Number(points[i][m.label]) }));
    const pick = down ? moves.sort((x, y) => x.by - y.by)[0] : up ? moves.sort((x, y) => y.by - x.by)[0] : moves[moves.length - 1];
    const from = (p: Row) => {
      const s = String(p[name]);
      if (grain === "quarter") return `${s.slice(0, 4)}-${String((Number(s.slice(-1)) - 1) * 3 + 1).padStart(2, "0")}-01`;
      return s.length === 4 ? `${s}-01-01` : s.length === 7 ? `${s}-01` : s;
    };
    const span = (d: string): Span => ({ label: nameOf(d, grain), from: d, to: shift(d, grain, 1) });
    if (down || up) this.plan.notes.push(`No period was given, so I looked at the biggest ${down ? "fall" : "rise"} between two ${grain}s.`);
    return [span(from(points[pick.at - 1])), span(from(points[pick.at]))];
  }
  asked = "";

  /** Picks the column whose groups moved least like the rest, which is where the reason is. */
  private explain(m: Metric, a: Span, b: Span, extra: string[], skip?: string) {
    let best: { column: Column; rows: Array<{ name: string; old: number; now: number }>; score: number } | null = null;
    for (const column of this.dimensions(60)) {
      if (column.name === skip || this.plan.where.some((f) => f.column === column.name && f.values?.length === 1)) continue;
      const rows = this.between({ type: "column", column: column.name, label: column.label }, m, a, b, extra);
      const [old, now] = [rows.reduce((s, r) => s + r.old, 0), rows.reduce((s, r) => s + r.now, 0)];
      const change = now - old;
      if (!change || rows.length < 2) continue;
      rows.sort((x, y) => (y.now - y.old - (x.now - x.old)) * Math.sign(change));
      const surprise = (rows[0].now - rows[0].old) / change - (old ? rows[0].old / old : 0);
      const score = surprise - column.distinct * 0.002;
      if (!best || score > best.score) best = { column, rows, score };
    }
    return best;
  }
  private behind(a: Span, b: Span): DataRow[] {
    return this.set.columns.filter((c) => c.role === "measure").slice(0, 10).map((c) => {
      const m = sumOf(c);
      return { Figure: m.label, [a.label]: tidy(this.one(m, [a]) ?? 0), [b.label]: tidy(this.one(m, [b]) ?? 0) };
    });
  }

  private relate(): Answer {
    const { plan, set } = this;
    const columns = plan.metrics.map((m) => set.columns.find((c) => c.name === m.column)).filter((c): c is Column => Boolean(c));
    const rows = this.session.run(`SELECT *${this.from()}${this.whereSql(plan.spans)}`);
    const pairOf = (x: Column, y: Column) => rows.filter((r) => typeof r[x.name] === "number" && typeof r[y.name] === "number").map((r) => [r[x.name] as number, r[y.name] as number]);
    const strength = (r: number) => (Math.abs(r) >= 0.7 ? "strong" : Math.abs(r) >= 0.4 ? "moderate" : Math.abs(r) >= 0.2 ? "weak" : "almost no");
    const warn = ["Two things moving together does not prove that one causes the other."];
    if (columns.length >= 2) {
      const [x, y] = columns;
      const points = pairOf(x, y);
      if (points.length < 3) return this.finish("There are too few rows to compare these two.");
      const r = correlation(points.map((p) => p[0]), points.map((p) => p[1]));
      this.queries = [`SELECT ${quote(x.name)}, ${quote(y.name)}${this.from()}${this.whereSql(plan.spans)}`];
      const step = Math.max(1, Math.floor(points.length / 400));
      return this.finish(`There is ${strength(r) === "almost no" ? "almost no" : `a ${strength(r)} ${r > 0 ? "positive" : "negative"}`} link between ${lower(x.label)} and ${lower(y.label)} (correlation ${r.toFixed(2)}, ${points.length} rows).${Math.abs(r) >= 0.2 ? ` When ${lower(x.label)} goes up, ${lower(y.label)} usually goes ${r > 0 ? "up" : "down"}.` : ""}`, {
        value: r, limitations: warn, visualizations: [{ viz_type: "scatter", title: `${x.label} and ${y.label}`, value_format: y.kind, currency: set.currency, x_axis_label: x.label, y_axis_label: y.label, data: points.filter((_, i) => i % step === 0).map(([a, b]) => ({ x: a, y: b })) }],
      });
    }
    const target = columns[0] ?? set.columns.find((c) => c.name === mainMetric(set)?.column);
    if (!target) return this.help();
    const links = set.columns.filter((c) => c.role === "measure" && c !== target).map((c) => {
      const points = pairOf(c, target);
      return { name: c.label, r: points.length > 2 ? correlation(points.map((p) => p[0]), points.map((p) => p[1])) : 0 };
    });
    const all = rows.map((r) => r[target.name]).filter((v): v is number => typeof v === "number");
    const avg = all.reduce((a, b) => a + b, 0) / all.length;
    const spread = all.reduce((s, v) => s + (v - avg) ** 2, 0);
    for (const d of this.dimensions(30)) {
      const groups = new Map<string, number[]>();
      for (const r of rows) if (typeof r[target.name] === "number" && r[d.name] !== null) groups.set(String(r[d.name]), [...(groups.get(String(r[d.name])) ?? []), r[target.name] as number]);
      const between = [...groups.values()].reduce((s, g) => s + g.length * (g.reduce((a, b) => a + b, 0) / g.length - avg) ** 2, 0);
      links.push({ name: d.label, r: spread ? Math.sqrt(between / spread) : 0 });
    }
    links.sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
    if (!links.length) return this.finish(`There is nothing else in the file to compare ${lower(target.label)} with.`);
    const table = links.map((l) => ({ Column: l.name, Strength: Math.round(Math.abs(l.r) * 100) / 100, Link: strength(l.r) }));
    this.queries = [`SELECT *${this.from()}${this.whereSql(plan.spans)}`];
    return this.finish(`${links[0].name} has the strongest link with ${lower(target.label)} (${strength(links[0].r)}, ${Math.abs(links[0].r).toFixed(2)} out of 1)${links[1] ? `, followed by ${links[1].name} (${Math.abs(links[1].r).toFixed(2)})` : ""}.`, {
      value: links[0].r, table, limitations: warn, visualizations: [{ viz_type: "bar", title: `What moves with ${lower(target.label)}`, value_format: "number", data: table.slice(0, 12).map((r) => ({ name: r.Column, Strength: r.Strength })) }],
    });
  }

  private outliers(): Answer {
    const { plan, set } = this;
    const m = plan.metrics[0];
    const time = plan.groups.find((g) => g.type === "time");
    if (time || !m.column) {
      const grain = this.grain();
      const name = this.groupName({ type: "time", grain, label: grain });
      const points = this.series(grain, [m], plan.spans);
      const scores = robustScores(points.map((p) => Number(p[m.label])));
      const odd = points.map((p, i) => ({ p, s: scores[i] })).filter((x) => Math.abs(x.s) > 3).sort((x, y) => Math.abs(y.s) - Math.abs(x.s));
      return this.finish(odd.length ? `${odd.length} ${odd.length === 1 ? grain : `${grain}s`} stand out${this.scope()}: ${list(odd.slice(0, 4).map((x) => `${periodName(x.p[name], grain)} (${this.money(Number(x.p[m.label]), m)}, ${x.s > 0 ? "high" : "low"})`))}.` : `No ${grain} stands out${this.scope()}. All of them are close to the usual level.`, { value: odd.length, table: this.clean(odd.length ? odd.map((x) => x.p) : points, grain), visualizations: [this.chart(points, `${m.label} by ${grain}`, [m], "line", grain)] });
    }
    const rows = this.run(`SELECT *${this.from()}${this.whereSql(plan.spans, [`${quote(m.column)} IS NOT NULL`])}`);
    const values = rows.map((r) => Number(r[m.column!]));
    // Amounts often have a long tail, so compare them on a log scale when they are all positive.
    const log = values.every((v) => v > 0);
    const scores = robustScores(log ? values.map(Math.log) : values);
    const odd = rows.map((r, i) => ({ r, s: scores[i] })).filter((x) => Math.abs(x.s) > 3.5).sort((x, y) => Math.abs(y.s) - Math.abs(x.s));
    const label = humanize(m.column);
    if (!odd.length) return this.finish(`Nothing unusual was found in ${lower(label)}${this.scope()}. All ${rows.length.toLocaleString("en-US")} rows are within the normal range.`, { value: 0 });
    const typical = [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
    const about = set.columns.filter((c) => c.role !== "measure").slice(0, 3).map((c) => odd[0].r[c.name]).filter((v) => v !== null);
    return this.finish(`${odd.length} ${odd.length === 1 ? "row has" : "rows have"} an unusual ${lower(label)}${this.scope()}. The most unusual is ${this.money(Number(odd[0].r[m.column]), m)}${about.length ? ` (${about.map((v) => periodName(v, "day")).join(", ")})` : ""}, while a typical row is ${this.money(typical, m)}.`, { value: odd.length, table: this.clean(odd.slice(0, 50).map((x) => x.r)) });
  }

  private spread(): Answer {
    const [m] = this.plan.metrics;
    if (!m.column || this.plan.groups.length) return this.plan.groups.length ? this.table() : this.value();
    const values = this.run(`SELECT ${quote(m.column)} AS v${this.from()}${this.whereSql(this.plan.spans, [`${quote(m.column)} IS NOT NULL`])}\nORDER BY 1`).map((r) => Number(r.v));
    const at = (q: number) => values[Math.round((values.length - 1) * q)];
    const top = at(0.98) || values[values.length - 1];
    const count = Math.min(12, Math.max(5, Math.ceil(Math.log2(values.length)) + 1));
    const raw = (top - values[0]) / count || 1;
    const size = 10 ** Math.floor(Math.log10(raw));
    const width = [1, 2, 2.5, 5, 10].map((x) => x * size).find((x) => x >= raw)!;
    const start = Math.floor(values[0] / width) * width;
    const bins = Array.from({ length: Math.ceil((top - start) / width) || 1 }, (_, i) => ({ from: start + i * width, n: 0 }));
    for (const v of values) bins[Math.min(bins.length - 1, Math.floor((v - start) / width))].n++;
    const label = humanize(m.column);
    const s = (v: number) => this.money(v, m);
    return this.finish(`Half of the rows have ${lower(label)} between ${s(at(0.25))} and ${s(at(0.75))}. The middle value is ${s(at(0.5))}, the lowest is ${s(values[0])} and the highest is ${s(values[values.length - 1])}.`, {
      value: at(0.5), table: [{ Lowest: tidy(values[0]), "Lower quarter": tidy(at(0.25)), Middle: tidy(at(0.5)), "Upper quarter": tidy(at(0.75)), Highest: tidy(values[values.length - 1]) }],
      visualizations: [{ viz_type: "bar", title: `How ${lower(label)} is spread`, value_format: "number", data: bins.map((b, i) => ({ name: `${Math.round(b.from).toLocaleString("en-US")}${i === bins.length - 1 ? "+" : ""}`, Rows: b.n })) }],
    });
  }

  private pareto(): Answer {
    const { plan } = this;
    const m = plan.metrics.find((x) => x.additive && x.how !== "count") ?? mainMetric(this.set)!;
    const group = plan.groups.find((g) => g.type === "column") ?? (plan.metrics[0]?.how === "count" && plan.metrics[0].column ? ({ type: "column", column: plan.metrics[0].column, label: "" } as Group) : null) ?? this.dimensions(5000).sort((a, b) => b.distinct - a.distinct).map((d) => ({ type: "column", column: d.name, label: d.label }) as Group)[0];
    if (!group) return this.value();
    const name = this.groupName(group);
    const points = this.many([group], [m], plan.spans, "\nORDER BY 2 DESC");
    const total = points.reduce((s, p) => s + Number(p[m.label]), 0);
    const goal = Number(this.asked.match(/(\d{2})\s?%/)?.[1] ?? 80);
    let sum = 0;
    const table = points.map((p) => ({ [name]: p[name], [m.label]: tidy(Number(p[m.label])), "Running share %": Math.round((1000 * (sum += Number(p[m.label]))) / total) / 10 }));
    const n = table.findIndex((r) => Number(r["Running share %"]) >= goal) + 1;
    return this.finish(`${n} of ${points.length} ${plural(lower(name))} (${this.percent((100 * n) / points.length)}) bring ${goal}% of ${lower(m.label)}${this.scope()}. The largest is ${points[0][name]}.`, { value: n, table: table as DataRow[], visualizations: [this.chart(points.slice(0, 25), `${m.label} by ${lower(name)}`, [m], "bar")] });
  }

  private rowsOf(): Answer {
    const n = this.plan.limit ?? 100;
    const order = this.plan.where.find((f) => f.column.startsWith("#"))?.column.slice(1);
    const rows = this.run(`SELECT *${this.from()}${this.whereSql(this.plan.spans)}${order ? `\nORDER BY ${quote(order)} DESC` : ""}\nLIMIT ${n}`);
    const found = Number(this.session.run(`SELECT COUNT(*) AS n${this.from()}${this.whereSql(this.plan.spans)}`)[0].n);
    const who = this.set.columns.find((c) => c.role === "dimension" && c.distinct >= this.set.rows.length * 0.9);
    const names = who && found <= 12 ? ` ${list(rows.map((r) => String(r[who.name])))}.` : "";
    return this.finish(`${found.toLocaleString("en-US")} ${found === 1 ? "row matches" : "rows match"}${this.plan.where.length || this.plan.spans.length ? `: ${this.scope().trim().replace(/^for /, "")}` : ""}.${found > rows.length ? ` The first ${rows.length} are shown.` : ""}${names}`, { value: found, table: this.clean(rows) });
  }

  private ratios(): Answer {
    const metrics = ratioMetrics(this.set);
    if (!metrics.length) return this.finish("This file does not have the figures needed for financial ratios, such as revenue, expenses and net profit.", { sql: null });
    this.plan.metrics = metrics;
    const time = this.set.time;
    const rows = time ? this.series(time.grain, metrics, this.plan.spans) : this.run(`SELECT ${metrics.map((m) => `${m.sql} AS ${quote(m.label)}`).join(", ")}${this.from()}`);
    return { ...this.finish(`${metrics.length} ratios can be worked out from this file: ${list(metrics.map((m) => lower(m.label)))}.`, { value: metrics.length, table: this.clean(rows, time?.grain) }), reading: ["All ratios"] };
  }

  private columns(): Answer {
    const role = { measure: "Number", dimension: "Group", id: "Identifier", time: "Date or period" };
    const { set } = this;
    const time = set.time ? ` from ${periodName(set.time.first, set.time.type === "date" ? "day" : "year")} to ${periodName(set.time.last, "day")}` : "";
    return this.finish(`This file has ${set.rows.length.toLocaleString("en-US")} rows and ${set.columns.length} columns${set.time?.type === "order" ? "" : time}. You can measure ${list(set.columns.filter((c) => c.role === "measure").slice(0, 6).map((c) => c.label))}${this.dimensions().length ? ` and group by ${list(this.dimensions().slice(0, 5).map((c) => c.label))}` : ""}.`, {
      sql: null, value: set.rows.length,
      table: set.columns.map((c) => ({ Column: c.label, Kind: role[c.role], "Different values": c.distinct, "Empty cells": c.missing, Examples: c.values.slice(0, 3).join(", ") })),
    });
  }

  private quality(): Answer {
    const { set } = this;
    const empty = set.columns.filter((c) => c.missing);
    const seen = new Set<string>();
    let copies = 0;
    for (const r of set.rows) {
      const key = JSON.stringify(set.columns.map((c) => r[c.name]));
      if (seen.has(key)) copies++;
      seen.add(key);
    }
    const parts = [
      empty.length ? `${list(empty.sort((a, b) => b.missing - a.missing).slice(0, 5).map((c) => `${c.label} (${c.missing})`))} ${empty.length === 1 ? "has" : "have"} empty cells.` : "No column has empty cells.",
      copies ? `${copies} ${copies === 1 ? "row is an exact copy" : "rows are exact copies"} of another row.` : "There are no duplicate rows.",
    ];
    return this.finish(parts.join(" "), { value: copies, sql: null, table: set.columns.map((c) => ({ Column: c.label, "Empty cells": c.missing, "Empty %": Math.round((1000 * c.missing) / set.rows.length) / 10 })), limitations: set.notes });
  }

  private overview(): Answer {
    const { set, plan } = this;
    const m = mainMetric(set);
    if (!m) return this.columns();
    plan.metrics = [m];
    const total = this.one(m, plan.spans) ?? 0;
    const insights: Insight[] = [];
    const visualizations: Visualization[] = [];
    const kpis: KPICard[] = [{ label: m.how === "sum" ? totalOf(m.label) : m.label, value: this.money(total, m) }];
    const id = set.columns.find((c) => c.role === "id" && c.distinct > set.rows.length * 0.3);
    if (set.rows.length > 30) {
      const orders = countOf(set, id);
      const n = this.one(orders, plan.spans) ?? 0;
      kpis.push({ label: orders.label, value: n.toLocaleString("en-US") });
      if (m.additive && n) kpis.push({ label: `Average ${lower(m.label)} per ${id ? lower(orders.label.replace(/^Number of /, "").replace(/s$/, "")) : "row"}`, value: this.money(total / n, m) });
    } else for (const c of set.columns.filter((x) => x.role === "measure" && x.name !== m.column).slice(0, 2)) kpis.push({ label: sumOf(c).how === "sum" ? totalOf(c.label) : `Average ${lower(c.label)}`, value: this.money(this.one(sumOf(c), plan.spans) ?? 0, sumOf(c)) });
    const net = ratioMetrics(set).find((x) => x.label === humanize("net_profit_margin_pct"));
    if (net) kpis.push({ label: net.label, value: this.money(this.one(net, plan.spans) ?? 0, net) });
    let trend = "";
    if (set.time) {
      const grain = set.time.grain;
      let points = this.series(grain, [m], plan.spans).filter((p) => p[m.label] !== null);
      if (points.length > 1) visualizations.push(this.chart(points, `${m.label} by ${grain}`, [m], "line", grain));
      if (set.time.partial && points.length > 3) points = points.slice(0, -1);
      const name = this.groupName({ type: "time", grain, label: grain });
      if (points.length > 2) {
        const half = Math.floor(points.length / 2);
        const avg = (p: Row[]) => p.reduce((s, r) => s + Number(r[m.label]), 0) / p.length;
        const change = (100 * (avg(points.slice(-half)) - avg(points.slice(0, half)))) / avg(points.slice(0, half));
        trend = ` It is ${Math.abs(change) < 3 ? "steady" : change > 0 ? "growing" : "falling"}: the later half is ${this.percent(change)} ${change > 0 ? "above" : "below"} the earlier half.`;
        const sorted = [...points].sort((a, b) => Number(b[m.label]) - Number(a[m.label]));
        insights.push({ insight_type: "trend", title: "Best and weakest", content: `${periodName(sorted[0][name], grain)} was the best ${grain} (${this.money(Number(sorted[0][m.label]), m)}) and ${periodName(sorted[sorted.length - 1][name], grain)} the weakest (${this.money(Number(sorted[sorted.length - 1][m.label]), m)}).`, severity: "info" });
      }
    }
    for (const d of this.dimensions().slice(0, 3)) {
      const points = this.many([{ type: "column", column: d.name, label: d.label }], [m], plan.spans, "\nORDER BY 2 DESC");
      if (points.length < 2) continue;
      const share = (100 * Number(points[0][m.label])) / points.reduce((s, p) => s + Number(p[m.label]), 0);
      insights.push({ insight_type: "comparison", title: d.label, content: `${points[0][d.label]} leads with ${this.money(Number(points[0][m.label]), m)}${m.additive ? ` (${this.percent(share)})` : ""}. ${points[points.length - 1][d.label]} is last with ${this.money(Number(points[points.length - 1][m.label]), m)}.`, severity: share > 60 && m.additive ? "warning" : "info" });
      if (visualizations.length < 2) visualizations.push(this.chart(points.slice(0, 12), `${m.label} by ${lower(d.label)}`, [m], "bar"));
    }
    return this.finish(`${m.how === "sum" ? totalOf(m.label) : m.label}${this.scope()} is ${this.money(total, m)}.${trend}`, { value: total, kpis, insights, visualizations, sql: this.queries.join(";\n\n") });
  }

  private clean(rows: Row[], grain?: Grain): DataRow[] {
    return rows.slice(0, 200).map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith("_")).map(([k, v], i) => [k, v === null ? "" : typeof v === "number" && !(i === 0 && grain) ? tidy(v) : i === 0 && grain ? periodName(v, grain) : v])));
  }
  private chart(rows: Row[], title: string, metrics: Metric[], shape: "line" | "bar", grain?: Grain): Visualization {
    const [name] = Object.keys(rows[0]);
    // Money and percentages never share an axis.
    const kept = metrics.filter((m) => m.kind === metrics[0].kind);
    return {
      viz_type: kept.length > 1 ? (shape === "line" ? "multi_line" : "multi_bar") : shape, title, value_format: metrics[0].kind, currency: this.set.currency, show_legend: kept.length > 1,
      data: rows.map((r) => ({ name: grain ? periodName(r[name], grain) : String(r[name] ?? ITEM), ...Object.fromEntries(kept.map((m) => [m.label, tidy(Number(r[m.label]) || 0)])) })),
    };
  }
}
