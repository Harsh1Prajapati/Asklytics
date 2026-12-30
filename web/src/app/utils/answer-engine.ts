/**
 * Answers plain-English questions about an uploaded CSV, Excel or JSON file, in the browser.
 *
 * question -> what is asked (metric, operation, grouping, filters) -> rows -> one sentence,
 * a table, a chart and the matching SQL. Nothing is guessed: if a metric is not in the
 * file, the answer says so.
 */

import type { Answer, DataRow, UploadedData, Visualization } from "../types/data";
import { formatNumber, humanize, valueKind } from "./format";
import { ALL_RATIOS, RATIOS, netProfit } from "./ratios";
import {
  CONCEPTS, aggregate, buildModel, groupRows, isAverageOnly, numbers, periodLabel, periodOrder,
  round, sortByPeriod, words,
} from "./table-model";
import type { Concept, TableModel } from "./table-model";

type Operation =
  | "value" | "total" | "average" | "median" | "highest" | "lowest" | "growth" | "cagr"
  | "running" | "trend" | "comparison" | "forecast" | "count";

const OPERATIONS: Array<[Operation, RegExp]> = [
  ["forecast", /\b(forecast|predict\w*|project(ed|ion)|next (year|month|quarter))\b/],
  ["cagr", /\bcagr\b|compound(ed)? annual/],
  ["running", /\b(running|cumulative|rolling) (total|sum)\b|\bcumulative\b/],
  ["count", /\b(how many|number of|count)\b/],
  ["average", /\b(average|avg|mean)\b/],
  ["median", /\bmedian\b/],
  ["highest", /\b(highest|maximum|max|peak|best|most|top|largest|biggest)\b/],
  ["lowest", /\b(lowest|minimum|min|worst|least|bottom|smallest)\b/],
  ["growth", /\b(growth|grow|grew|grown|yoy|year over year|year on year|mom|change|increased?|decreased?)\b/],
  ["trend", /\b(trend|over time|over the years|progression|month by month|year by year)\b/],
  ["comparison", /\b(compare|comparison|versus|vs)\b/],
  ["total", /\b(total|sum|combined|overall|altogether)\b/],
];

const list = (items: string[]) =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
const lower = (label: string) => label.replace(/\S+/g, (w) => (/^[A-Z][A-Z/]/.test(w) ? w : w.toLowerCase()));
const quote = (name: string) => (/^[a-z_][a-z0-9_]*$/i.test(name) ? name : `"${name}"`);
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Matches the word with or without a plural ending. */
const wordPattern = (text: string) => {
  const base = text.toLowerCase().replace(/(ies|es|s)$/, (end) => (end === "ies" ? "y" : ""));
  return new RegExp(`(?<![a-z0-9])${escape(base).replace(/y$/, "(y|ies)")}(e?s)?(?![a-z0-9])`, "i");
};

interface Filter {
  column: string;
  sql: string;
  label: string;
  test: (row: DataRow) => boolean;
}

export function suggestions(model: TableModel): string[] {
  const main = mainMeasure(model);
  if (!main) return [];
  const name = lower(humanize(main));
  const out = [`What is the total ${name}?`];
  if (model.period) out.push(`Show ${name} trend`);
  const dimension = groupable(model)[0];
  if (dimension) out.push(`${humanize(main)} by ${lower(humanize(dimension))}`);
  if (model.concepts.has("revenue") && (model.concepts.has("net_income") || model.concepts.has("expenses"))) {
    out.push("What is the net profit margin?");
  }
  return out.slice(0, 4);
}

function groupable(model: TableModel): string[] {
  return model.dimensions.filter((d) => {
    const distinct = new Set(model.rows.map((r) => String(r[d]))).size;
    return distinct > 1 && distinct <= Math.max(50, model.rows.length / 2);
  });
}

function mainMeasure(model: TableModel): string | undefined {
  return (
    model.concepts.get("revenue") ??
    model.measures.find((m) => valueKind(m) === "currency" && !isAverageOnly(m)) ??
    model.measures[0]
  );
}

function findOperation(question: string): Operation {
  const q = question.replace(/\b(top|bottom) line\b/g, " ").replace(/\btotal (assets?|equity|debt)\b/g, " ");
  return OPERATIONS.find(([, pattern]) => pattern.test(q))?.[0] ?? "value";
}

/** Columns the question names, in the order they are named. */
function findMeasures(question: string, model: TableModel): { measures: string[]; missing: Concept[] } {
  let rest = question;
  const found: Array<[number, string]> = [];
  const missing: Concept[] = [];
  const take = (match: RegExpMatchArray | null, column: string | undefined, concept?: Concept) => {
    if (!match) return;
    if (column) {
      if (!found.some(([, c]) => c === column)) found.push([match.index!, column]);
    } else if (concept) missing.push(concept);
    rest = rest.replace(match[0], " ".repeat(match[0].length));
  };
  for (const column of [...model.measures].sort((a, b) => b.length - a.length)) {
    const name = words(column).toLowerCase().replace(/\s*(inr|usd|eur|rs|crore|lakh|%|₹|\$)\s*$/g, "").trim();
    if (name) take(rest.match(wordPattern(name)), column);
  }
  for (const [concept, pattern] of CONCEPTS) {
    const match = rest.match(new RegExp(pattern.source, "i"));
    if (match) take(match, model.concepts.get(concept), concept);
  }
  return { measures: found.sort((a, b) => a[0] - b[0]).map(([, c]) => c), missing };
}

function findFilters(question: string, model: TableModel): Filter[] {
  const filters: Filter[] = [];
  const { period, rows } = model;
  const years = [...question.matchAll(/(?:\b|fy\s*)((?:19|20)\d{2})\b/g)].map((m) => Number(m[1]));
  const yearColumn = period && rows.some((r) => /(19|20)\d{2}/.test(String(r[period]))) ? period : null;

  if (yearColumn) {
    const yearOf = (row: DataRow) => Number(String(row[yearColumn]).match(/(?:19|20)\d{2}/)?.[0] ?? NaN);
    const add = (label: string, sql: string, test: (year: number) => boolean) =>
      filters.push({ column: yearColumn, label, sql, test: (r) => test(yearOf(r)) });
    const name = quote(yearColumn);
    const all = [...new Set(rows.map(yearOf).filter(Number.isFinite))].sort((a, b) => a - b);
    const lastN = question.match(/\b(?:last|latest|past|previous|recent)\s+(\d+)\s+years?\b/);
    const open = question.match(/\b(since|after|before)\s+(?:fy\s*)?((?:19|20)\d{2})\b/);
    const range = question.match(/((?:19|20)\d{2})\s*(?:-|–|to|and|through|until)\s*(?:fy\s*)?((?:19|20)\d{2})/);
    if (lastN || /\b(latest|most recent|current|last) (year|period)\b|\blatest\b/.test(question)) {
      const from = all[Math.max(0, all.length - (lastN ? Math.max(1, Number(lastN[1])) : 1))];
      add(from === all[all.length - 1] ? `${from}` : `${from} to ${all[all.length - 1]}`, `${name} >= ${from}`, (y) => y >= from);
    } else if (open) {
      const year = Number(open[2]);
      const tests = { since: (y: number) => y >= year, after: (y: number) => y > year, before: (y: number) => y < year };
      const signs = { since: ">=", after: ">", before: "<" };
      const word = open[1] as keyof typeof tests;
      add(`${word} ${year}`, `${name} ${signs[word]} ${year}`, tests[word]);
    } else if (range && !/\b(compare|vs|versus)\b/.test(question)) {
      const [from, to] = [Number(range[1]), Number(range[2])].sort((a, b) => a - b);
      add(`${from} to ${to}`, `${name} BETWEEN ${from} AND ${to}`, (y) => y >= from && y <= to);
    } else if (years.length) {
      add(list(years.map(String)), `${name} IN (${years.join(", ")})`, (y) => years.includes(y));
    }
  }

  const named = [...model.dimensions, ...(period ? [period] : [])];
  for (const column of named) {
    const values = [...new Set(rows.map((r) => String(r[column]).trim()))].filter(
      (v) => v.length > 1 && v.length < 60 && !/^[\d.,-]+$/.test(v),
    );
    if (values.length > 2000) continue;
    const hits = values.filter((v) => {
      const month = v.match(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*$/i);
      if (month) return new RegExp(`\\b${month[1]}[a-z]*\\b`, "i").test(question);
      return wordPattern(v).test(question) && !(column === yearColumn && /^(fy\s*)?\d{4}/i.test(v));
    });
    if (hits.length && hits.length < values.length) {
      const set = new Set(hits.map((h) => h.toLowerCase()));
      filters.push({
        column,
        label: list(hits),
        sql: `${quote(column)} IN (${hits.map((h) => `'${h.replace(/'/g, "''")}'`).join(", ")})`,
        test: (r) => set.has(String(r[column]).trim().toLowerCase()),
      });
    }
  }
  return filters;
}

function findGroup(question: string, model: TableModel): string | null {
  for (const column of [...model.dimensions].sort((a, b) => b.length - a.length)) {
    if (wordPattern(words(column)).test(question)) return column;
  }
  if (!model.period) return null;
  const asked = question.match(/\b(?:by|per|each|which|every|top \d+|bottom \d+)\s+(?:the\s+)?(year|month|quarter|period|date|day)s?\b/);
  return asked ? model.period : null;
}

const wrong = (message: string, model: TableModel): Answer => ({
  message,
  currency: model.currency,
  suggestions: suggestions(model),
});

export function answerQuestion(input: string, data: UploadedData): Answer {
  const question = ` ${input.toLowerCase().replace(/[?!,;:"]+/g, " ").replace(/\s+/g, " ").trim()} `;
  const models = data.sheets.map(buildModel).filter((m) => m.measures.length && m.rows.length);
  if (!models.length) return { message: "This file has no columns with numbers, so there is nothing to calculate." };
  // Use the sheet that knows the metric being asked about.
  const model =
    models.find((m) => findMeasures(question, m).measures.length) ??
    models.find((m) => findRatio(question, m)?.points.length) ??
    models[0];
  return answerFromModel(question, model);
}

function findRatio(question: string, model: TableModel) {
  const ratio = RATIOS.find((r) => r.asks.test(question));
  if (!ratio) return null;
  // The file may already hold the ratio as a column of its own.
  if (ratio.key !== "net_profit_margin_pct" && model.measures.some((m) => ratio.asks.test(words(m)))) return null;
  return { ratio, points: ratioPoints(model, model.rows, ratio.key) };
}

function conceptValues(model: TableModel, rows: DataRow[]): Partial<Record<Concept, number>> {
  const values: Partial<Record<Concept, number>> = {};
  for (const [concept, column] of model.concepts) {
    const value = aggregate(rows, column);
    if (value !== null) values[concept] = value;
  }
  return values;
}

function periodGroups(model: TableModel, rows: DataRow[]): Array<[string, DataRow[]]> {
  if (!model.period) return [["All data", rows]];
  return sortByPeriod([...groupRows(rows, periodLabel(model))], ([name]) => name);
}

function ratioPoints(model: TableModel, rows: DataRow[], key: string): Array<{ name: string; value: number }> {
  const ratio = RATIOS.find((r) => r.key === key)!;
  return periodGroups(model, rows).flatMap(([name, group]) => {
    const value = ratio.compute(conceptValues(model, group));
    return value === null || !Number.isFinite(value) ? [] : [{ name, value: round(value) }];
  });
}

function answerFromModel(question: string, model: TableModel): Answer {
  const filters = findFilters(question, model);
  const rows = model.rows.filter((r) => filters.every((f) => f.test(r)));
  const where = filters.length ? ` WHERE ${filters.map((f) => f.sql).join(" AND ")}` : "";
  const operation = findOperation(question);

  if (!rows.length) return wrong("No rows match this question. Check the year or name you asked about.", model);

  if (ALL_RATIOS.test(question)) return allRatios(model, rows, where);
  const asked = findRatio(question, model);
  if (asked) {
    if (!asked.points.length) {
      return wrong(`${humanize(asked.ratio.key)} cannot be calculated from this file. It needs ${asked.ratio.needs}.`, model);
    }
    const points = ratioPoints(model, rows, asked.ratio.key);
    return describeSeries({ model, points, column: asked.ratio.key, operation, where, question, expression: asked.ratio.formula });
  }

  const { measures, missing } = findMeasures(question, model);
  const group = findGroup(question, model);

  if (operation === "count" && !measures.length) return countRows(model, rows, group, where, filters);

  // Profit can be worked out when the file only has revenue and expenses.
  if (!measures.length && missing.includes("net_income") && model.concepts.has("revenue") && model.concepts.has("expenses")) {
    const derived = `Net profit`;
    const revenue = model.concepts.get("revenue")!;
    const expenses = model.concepts.get("expenses")!;
    const withProfit: TableModel = {
      ...model,
      rows: model.rows.map((r) => ({ ...r, [derived]: netProfit({ revenue: Number(r[revenue]) || 0, expenses: Number(r[expenses]) || 0 })! })),
      measures: [...model.measures, derived],
      concepts: new Map([...model.concepts, ["net_income", derived]]),
    };
    const answer = answerFromModel(question, withProfit);
    return {
      ...answer,
      sql: answer.sql?.replaceAll(`"${derived}"`, `(${quote(revenue)} - ${quote(expenses)})`),
      limitations: [`The file has no profit column, so profit is ${humanize(revenue)} minus ${humanize(expenses)}.`],
    };
  }

  if (!measures.length) {
    if (/\b(show|list|see|display|give)\b.*\b(data|table|rows|records|everything|file)\b|\ball data\b/.test(question)) {
      return {
        message: `Here ${rows.length === 1 ? "is 1 row" : `are ${Math.min(rows.length, 100)} of ${rows.length} rows`}.`,
        sql: `SELECT * FROM data${where} LIMIT 100`,
        table: rows.slice(0, 100),
        currency: model.currency,
        suggestions: suggestions(model),
      };
    }
    if (missing.length) {
      return wrong(
        `${humanize(missing[0])} was not found in this file. It has ${list(model.measures.slice(0, 8).map(humanize))}.`,
        model,
      );
    }
    const main = mainMeasure(model);
    if (main && (group || filters.length || /\b(earn(ed|t)?|sold|sell|performance)\b/.test(question))) measures.push(main);
    else {
      return wrong(
        `I could not match that to a column in this file. You can ask about ${list(model.measures.slice(0, 8).map(humanize))}.`,
        model,
      );
    }
  }

  return answerMeasures({ model, rows, where, filters, operation, group, measures: measures.slice(0, 4), question });
}

interface Request {
  model: TableModel;
  rows: DataRow[];
  where: string;
  filters: Filter[];
  operation: Operation;
  group: string | null;
  measures: string[];
  question: string;
}

const aggregateSql = (column: string, how?: "average") =>
  `${how === "average" || isAverageOnly(column) ? "AVG" : "SUM"}(${quote(column)})`;

function answerMeasures(request: Request): Answer {
  const { model, rows, where, filters, operation, measures, question } = request;
  const { currency, period } = model;
  const [main] = measures;
  const show = (value: number, column = main) => formatNumber(value, valueKind(column), currency);
  const scope = filters.length ? ` for ${list(filters.map((f) => f.label))}` : "";
  const base = { currency, suggestions: suggestions(model).filter((s) => ` ${s.toLowerCase().replace("?", "")} ` !== question) };

  // "Compare North and South": the named values become the groups.
  const several = filters.find((f) => rows.length > 1 && new Set(rows.map((r) => String(r[f.column]).trim().toLowerCase())).size > 1);
  let group = request.group;
  if (!group && operation === "comparison" && measures.length === 1 && several) group = several.column;
  if (!group && period && ["trend", "growth", "cagr", "running", "forecast"].includes(operation)) group = period;
  if (!group && period && operation === "comparison") group = period;
  if (!group && (operation === "highest" || operation === "lowest")) {
    group = period ?? groupable(model)[0] ?? model.dimensions[0] ?? null;
  }
  const onePerPeriod = period ? new Set(model.rows.map((r) => String(r[period]))).size === model.rows.length : false;
  if (!group && operation === "value" && period && onePerPeriod) group = period;

  if (!group) {
    const how = operation === "average" ? "average" : undefined;
    const values: DataRow = {};
    const parts = measures.map((column) => {
      const averaged = how === "average" || isAverageOnly(column);
      const all = numbers(rows, column).sort((a, b) => a - b);
      const middle = all.length ? (all[Math.floor((all.length - 1) / 2)] + all[Math.ceil((all.length - 1) / 2)]) / 2 : null;
      const value = operation === "median" ? middle : aggregate(rows, column, how);
      const kind = operation === "median" ? "Median" : averaged ? "Average" : "Total";
      if (value === null) return `${humanize(column)} has no numbers${scope}.`;
      values[`${kind} ${lower(humanize(column))}`] = round(value);
      return `${kind} ${lower(humanize(column))}${scope} is ${show(value, column)}.`;
    });
    const select = measures.map((c) =>
      operation === "median" ? `PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY ${quote(c)})` : aggregateSql(c, how),
    );
    const answer: Answer = {
      ...base,
      message: parts.join(" "),
      sql: `SELECT ${select.join(", ")} FROM data${where}`,
      table: Object.keys(values).length ? [values] : undefined,
    };
    // A total over many rows is easier to trust with its breakdown next to it.
    const over = period && !several ? periodGroups(model, rows) : [];
    if (over.length > 1 && operation !== "median") {
      const data = over.map(([name, g]) => ({ period: name, [main]: aggregate(g, main, how) ?? 0 }));
      answer.visualizations = [chart(data, `${humanize(main)} by ${lower(humanize(period!))}`, model, "line")];
    }
    return answer;
  }

  const byPeriod = group === period;
  const how = operation === "average" ? "average" : undefined;
  const groups = byPeriod ? periodGroups(model, rows) : [...groupRows(rows, (r) => String(r[group!]))];
  const points = groups.flatMap(([name, g]) => {
    const row: DataRow = { [group!]: name };
    for (const column of measures) {
      const value = aggregate(g, column, how);
      if (value !== null) row[column] = value;
    }
    return typeof row[main] === "number" ? [row] : [];
  });
  if (!points.length) return wrong(`${humanize(main)} has no numbers${scope}.`, model);

  if (measures.length === 1 && byPeriod && !(operation === "average" && request.group)) {
    return describeSeries({
      model, operation, where, question, column: main,
      points: points.map((p) => ({ name: String(p[group!]), value: p[main] as number })),
      expression: aggregateSql(main),
    });
  }

  const select = `SELECT ${quote(group)}, ${measures.map((c) => `${aggregateSql(c, how)} AS ${quote(c)}`).join(", ")} FROM data${where} GROUP BY ${quote(group)}`;
  const title = `${measures.map(humanize).join(" and ")} by ${lower(humanize(group))}`;

  if (byPeriod) {
    const first = points[0];
    const last = points[points.length - 1];
    const message = measures
      .filter((c) => typeof first[c] === "number" && typeof last[c] === "number")
      .map((c) => moved(humanize(c), { name: String(first[group!]), value: first[c] as number }, { name: String(last[group!]), value: last[c] as number }, (v) => show(v, c)))
      .join(" ");
    return { ...base, message, sql: `${select} ORDER BY ${quote(group)}`, table: points, visualizations: [chart(points, title, model, measures.length > 1 ? "bar" : "line")] };
  }

  const ascending = operation === "lowest";
  points.sort((a, b) => ((b[main] as number) - (a[main] as number)) * (ascending ? -1 : 1));
  const order = `${select} ORDER BY ${quote(main)} ${ascending ? "ASC" : "DESC"}`;
  if (operation === "highest" || operation === "lowest") {
    return superlative({ model, points, group, column: main, operation, sql: order, question });
  }
  const top = points[0];
  const low = points[points.length - 1];
  const share = !isAverageOnly(main) && how !== "average" && points.length > 2;
  const total = points.reduce((sum, p) => sum + (p[main] as number), 0);
  const message =
    points.length === 1
      ? `${humanize(main)} for ${top[group]} is ${show(top[main] as number)}.`
      : `${how ? "Average " : ""}${how ? lower(humanize(main)) : humanize(main)} is highest for ${top[group]} (${show(top[main] as number)}${share && total > 0 ? `, ${Math.round((100 * (top[main] as number)) / total)}% of the total` : ""}) and lowest for ${low[group]} (${show(low[main] as number)}).`;
  return { ...base, message, sql: order, table: points.slice(0, 100), visualizations: [chart(points.slice(0, 15), title, model, "bar")] };
}

function superlative(args: {
  model: TableModel; points: DataRow[]; group: string; column: string; operation: "highest" | "lowest"; sql: string; question: string;
}): Answer {
  const { model, points, group, column, operation, sql, question } = args;
  const count = Number(question.match(/\b(?:top|bottom|highest|lowest|best|worst)\s+(\d{1,2})\b/)?.[1] ?? 1);
  const best = points.slice(0, Math.max(1, count));
  const show = (p: DataRow) => formatNumber(p[column] as number, valueKind(column), model.currency);
  const name = lower(humanize(column));
  return {
    message:
      best.length === 1
        ? `${best[0][group]} had the ${operation} ${name}, ${show(best[0])}.`
        : `The ${operation} ${best.length} by ${name} are ${list(best.map((p) => `${p[group]} (${show(p)})`))}.`,
    sql: `${sql} LIMIT ${best.length}`,
    table: best,
    // Show the winner next to the others, not alone.
    visualizations: points.length > 1 ? [chart(points.slice(0, 15), `${humanize(column)} by ${lower(humanize(group))}`, model, "bar")] : undefined,
    currency: model.currency,
    suggestions: suggestions(model),
  };
}

type Point = { name: string; value: number };

function moved(label: string, first: Point, last: Point, show: (v: number) => string, percent = false): string {
  if (first.name === last.name) return `${label} in ${last.name} was ${show(last.value)}.`;
  const text = `${label} went from ${show(first.value)} in ${first.name} to ${show(last.value)} in ${last.name}`;
  if (percent || first.value <= 0) return `${text}.`;
  const change = (100 * (last.value - first.value)) / first.value;
  return `${text}, ${Math.abs(change) < 0.05 ? "unchanged" : `${change > 0 ? "up" : "down"} ${Math.abs(change).toFixed(1)}%`}.`;
}

function describeSeries(args: {
  model: TableModel; points: Point[]; column: string; operation: Operation; where: string; question: string; expression: string;
}): Answer {
  const { model, points, column, operation, where, question, expression } = args;
  const period = model.period ?? "Period";
  const label = humanize(column);
  const kind = valueKind(column);
  const show = (v: number) => formatNumber(v, kind, model.currency);
  const base = { currency: model.currency, suggestions: suggestions(model) };
  if (!points.length) return wrong(`${label} has no value for that period.`, model);

  const table: DataRow[] = points.map((p) => ({ [period]: p.name, [column]: p.value }));
  const sql = `SELECT ${quote(period)}, ${expression} AS ${quote(column)} FROM data${where} GROUP BY ${quote(period)} ORDER BY ${quote(period)}`;
  const line = points.length > 1 ? [chart(table, `${label} by ${lower(humanize(period))}`, model, "line")] : undefined;
  const first = points[0];
  const last = points[points.length - 1];
  const sum = points.reduce((total, p) => total + p.value, 0);

  switch (operation) {
    case "highest":
    case "lowest": {
      const sign = operation === "highest" ? -1 : 1;
      const sorted = [...points].sort((a, b) => sign * (a.value - b.value)).map((p) => ({ [period]: p.name, [column]: p.value }));
      const direction = operation === "highest" ? "DESC" : "ASC";
      const answer = superlative({
        model, points: sorted, group: period, column, operation, question,
        sql: sql.replace(/ORDER BY .*$/, `ORDER BY ${quote(column)} ${direction}`),
      });
      return { ...answer, visualizations: line };
    }
    case "average": {
      const average = round(sum / points.length);
      return { ...base, message: `Average ${lower(label)} is ${show(average)} across ${points.length} periods.`, sql: `SELECT AVG(${quote(column)}) FROM (${sql})`, table, visualizations: line };
    }
    case "total":
      if (kind !== "percent" && !isAverageOnly(column)) {
        return { ...base, message: `Total ${lower(label)} is ${show(round(sum))}.`, sql: `SELECT SUM(${quote(column)}) FROM (${sql})`, table, visualizations: line };
      }
      break;
    case "growth": {
      // Compare with the period before, even when only one year was asked for.
      const every = where ? fullSeries(model, column) : points;
      const wanted = new Set(points.map((p) => p.name));
      const grown = every.flatMap((p, i) => {
        const before = every[i - 1];
        if (!before || !wanted.has(p.name)) return [];
        return [{ [period]: p.name, [column]: p.value, Growth: before.value ? round((100 * (p.value - before.value)) / Math.abs(before.value)) : 0 }];
      });
      if (!grown.length) return wrong(`Growth needs an earlier period to compare with, and there is none before ${first.name}.`, model);
      const latest = grown[grown.length - 1];
      const change = latest.Growth as number;
      const previous = every[every.findIndex((p) => p.name === latest[period]) - 1];
      return {
        ...base,
        message: `${label} ${change >= 0 ? "grew" : "fell"} ${formatNumber(Math.abs(change), "percent")} in ${latest[period]} compared with ${previous.name}.`,
        sql: sql.replace(` FROM data`, `, 100.0 * (${expression} - LAG(${expression}) OVER (ORDER BY ${quote(period)})) / LAG(${expression}) OVER (ORDER BY ${quote(period)}) AS "Growth" FROM data`),
        table: grown,
        visualizations: grown.length > 1 ? [chart(grown.map((g) => ({ [period]: g[period], Growth: g.Growth })), `${label} growth`, model, "bar")] : undefined,
      };
    }
    case "cagr": {
      const years = Math.round((periodOrder(last.name) - periodOrder(first.name)) / 372);
      if (years < 1 || first.value <= 0 || last.value <= 0) return wrong("CAGR needs at least two different years with positive values.", model);
      const rate = round(100 * ((last.value / first.value) ** (1 / years) - 1));
      return { ...base, message: `${label} grew at a compound rate of ${formatNumber(rate, "percent")} a year from ${first.name} to ${last.name}.`, sql, table, visualizations: line };
    }
    case "running": {
      let total = 0;
      const name = `Running ${lower(label)}`;
      const running = points.map((p) => ({ [period]: p.name, [name]: round((total += p.value)) }));
      return { ...base, message: `Running total of ${lower(label)} reaches ${show(round(total))} in ${last.name}.`, sql: sql.replace(expression, `SUM(${expression}) OVER (ORDER BY ${quote(period)})`), table: running, visualizations: [chart(running, name, model, "line")] };
    }
    case "forecast": {
      if (points.length < 3) return wrong(`A forecast needs at least 3 periods. This has ${points.length}.`, model);
      const middle = (points.length - 1) / 2;
      const mean = sum / points.length;
      const slope =
        points.reduce((s, p, i) => s + (i - middle) * (p.value - mean), 0) / points.reduce((s, _, i) => s + (i - middle) ** 2, 0);
      const value = round(mean + slope * (points.length - middle));
      const year = /^(fy\s*)?(19|20)\d{2}$/i.test(last.name) ? String(Number(last.name.match(/\d{4}/)![0]) + 1) : "Next period";
      const estimated = [...table, { [period]: `${year} (estimate)`, [column]: value }];
      return {
        ...base,
        message: `If the trend so far continues, ${lower(label)} in ${year === "Next period" ? "the next period" : year} would be about ${show(value)}.`,
        sql, table: estimated,
        visualizations: [chart(estimated, `${label} with next estimate`, model, "line")],
        limitations: ["This is a straight-line estimate from past periods, not a guarantee."],
      };
    }
  }
  return { ...base, message: moved(label, first, last, show, kind === "percent"), sql, table, visualizations: line };
}

function fullSeries(model: TableModel, column: string): Point[] {
  if (RATIOS.some((r) => r.key === column)) return ratioPoints(model, model.rows, column);
  return periodGroups(model, model.rows).flatMap(([name, g]) => {
    const value = aggregate(g, column);
    return value === null ? [] : [{ name, value }];
  });
}

function allRatios(model: TableModel, rows: DataRow[], where: string): Answer {
  const period = model.period ?? "Period";
  const ready = RATIOS.filter((r) => ratioPoints(model, rows, r.key).length);
  if (!ready.length) return wrong("This file does not have the figures needed for financial ratios, such as revenue, expenses and net profit.", model);
  const table = periodGroups(model, rows).map(([name, group]) => {
    const values = conceptValues(model, group);
    const row: DataRow = { [period]: name };
    for (const ratio of ready) {
      const value = ratio.compute(values);
      row[ratio.key] = value === null ? "" : round(value);
    }
    return row;
  });
  return {
    message: `${ready.length} ratios can be calculated from this file: ${list(ready.map((r) => humanize(r.key)))}.`,
    sql: `SELECT ${quote(period)}, ${ready.map((r) => `${r.formula} AS ${r.key}`).join(", ")} FROM data${where} ORDER BY ${quote(period)}`,
    table,
    currency: model.currency,
    suggestions: suggestions(model),
  };
}

function countRows(model: TableModel, rows: DataRow[], group: string | null, where: string, filters: Filter[]): Answer {
  const scope = filters.length ? ` for ${list(filters.map((f) => f.label))}` : "";
  const base = { currency: model.currency, suggestions: suggestions(model) };
  if (group) {
    const groups = [...groupRows(rows, (r) => String(r[group]))].sort((a, b) => b[1].length - a[1].length);
    return {
      ...base,
      message: `There are ${groups.length} different values of ${lower(humanize(group))}${scope}.`,
      sql: `SELECT ${quote(group)}, COUNT(*) AS "Rows" FROM data${where} GROUP BY ${quote(group)}`,
      table: groups.slice(0, 100).map(([name, g]) => ({ [group]: name, Rows: g.length })),
    };
  }
  return { ...base, message: `There are ${rows.length} rows${scope}.`, sql: `SELECT COUNT(*) FROM data${where}`, table: [{ Rows: rows.length }] };
}

function chart(rows: DataRow[], title: string, model: TableModel, shape: "line" | "bar"): Visualization {
  const [label, ...series] = Object.keys(rows[0]);
  const kind = valueKind(series[0]);
  // Money and percentages never share an axis.
  const kept = series.filter((s) => valueKind(s) === kind);
  const type = kept.length > 1 ? (shape === "line" ? "multi_line" : "multi_bar") : shape;
  return {
    viz_type: type,
    title,
    value_format: kind,
    currency: model.currency,
    show_legend: kept.length > 1,
    data: rows.map((r) => Object.fromEntries([["name", String(r[label])], ...kept.map((s) => [s, r[s]])])),
  };
}
