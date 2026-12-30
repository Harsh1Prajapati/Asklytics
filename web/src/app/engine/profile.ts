/** Works out what each column of a sheet is, and cleans dates and spellings before the rows go into SQL. */

import type { SheetData } from "../types/data";
import { humanize, valueKind } from "../utils/format";
import { CONCEPTS, detectCurrency, isAverageOnly, periodOrder, widen, words } from "../utils/table-model";
import type { Column, Dataset, Grain, Role, Row, TimeAxis } from "./types";

export const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const TIME_NAME = /\b(date|day|month|quarter|qtr|year|fy|fiscal|period|time|week)\b/i;
const ID_NAME = /\b(id|code|zip|pin|pincode|phone|mobile|sr|serial|s no|no|number|sku|email|invoice|ref)\b/i;
const BALANCE = /\b(assets?|liabilit(y|ies)|equity|debt|borrowings?|inventory|stock|receivables?|payables?|balance|headcount|cash)\b/i;
const two = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d = 1) => `${y}-${two(m)}-${two(d)}`;
const blank = (v: unknown) => v === "" || v === null || v === undefined;

type Parsed = { date: string; grain: Grain } | null;

/** Reads "2024-03-12", "12/03/2024", "12 Mar 2024", "Mar-24", "Q1 2024" and "2024-03". */
function readDate(value: unknown, dayFirst: boolean): Parsed {
  const text = String(value).trim().toLowerCase().replace(/[T ]\d{1,2}:\d{2}.*$/i, "");
  let m = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return valid(+m[1], +m[2], +m[3], "day");
  m = text.match(/^(\d{4})[-/](\d{1,2})$/);
  if (m) return valid(+m[1], +m[2], 1, "month");
  m = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (m) return dayFirst ? valid(year(m[3]), +m[2], +m[1], "day") : valid(year(m[3]), +m[1], +m[2], "day");
  m = text.match(/^(\d{1,2})(?:st|nd|rd|th)?[-\s]([a-z]{3,9})[-,\s]+(\d{2}|\d{4})$/);
  if (m && month(m[2])) return valid(year(m[3]), month(m[2]), +m[1], "day");
  m = text.match(/^([a-z]{3,9})[-\s](\d{1,2})(?:st|nd|rd|th)?,?\s(\d{4})$/);
  if (m && month(m[1])) return valid(+m[3], month(m[1]), +m[2], "day");
  m = text.match(/^([a-z]{3,9})[-\s'’,]*(\d{4}|\d{2})$/);
  if (m && month(m[1])) return valid(year(m[2]), month(m[1]), 1, "month");
  m = text.match(/^(?:q([1-4])[-\s]*(\d{4})|(\d{4})[-\s]*q([1-4]))$/);
  if (m) return valid(+(m[2] ?? m[3]), (+(m[1] ?? m[4]) - 1) * 3 + 1, 1, "quarter");
  return null;
}
const year = (text: string) => (text.length === 2 ? 2000 + Number(text) : Number(text));
const month = (text: string) => MONTHS.findIndex((name) => text.startsWith(name)) + 1;
const valid = (y: number, m: number, d: number, grain: Grain): Parsed =>
  y > 1900 && y < 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? { date: iso(y, m, d), grain } : null;

/** "North", "north " and "NORTH" are one value: keep the spelling used most. */
function unifySpelling(rows: Row[], column: string): number {
  const seen = new Map<string, Map<string, number>>();
  for (const row of rows) {
    if (blank(row[column])) continue;
    const text = String(row[column]).replace(/\s+/g, " ").trim();
    row[column] = text;
    const forms = seen.get(text.toLowerCase()) ?? new Map<string, number>();
    seen.set(text.toLowerCase(), forms.set(text, (forms.get(text) ?? 0) + 1));
  }
  const best = new Map([...seen].filter(([, f]) => f.size > 1).map(([k, f]) => [k, [...f].sort((a, b) => b[1] - a[1])[0][0]]));
  let changed = 0;
  if (best.size) {
    for (const row of rows) {
      const form = best.get(String(row[column]).toLowerCase());
      if (form && form !== row[column]) {
        row[column] = form;
        changed++;
      }
    }
  }
  return changed;
}

function daysIn(date: string, grain: Grain): number {
  const [y, m] = date.split("-").map(Number);
  if (grain === "month") return new Date(y, m, 0).getDate();
  return grain === "year" ? 365 : 1;
}

/** Finds the time column and rewrites it so SQL can sort and filter it. */
function findTime(rows: Row[], names: string[]): TimeAxis | null {
  const filled = (c: string) => rows.map((r) => r[c]).filter((v) => !blank(v));
  const candidates = [...names].sort((a, b) => Number(TIME_NAME.test(words(b))) - Number(TIME_NAME.test(words(a))));

  for (const column of candidates) {
    const values = filled(column);
    if (!values.length || values.every((v) => typeof v === "number")) continue;
    const parts = values.map((v) => String(v).match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/)).filter((m) => m !== null);
    const dayFirst = !parts.some((m) => +m[2] > 12) || parts.some((m) => +m[1] > 12);
    const parsed = values.map((v) => readDate(v, dayFirst));
    if (parsed.filter(Boolean).length < values.length * 0.8) continue;
    for (const row of rows) row[column] = blank(row[column]) ? null : (readDate(row[column], dayFirst)?.date ?? null);
    const grain = (["day", "month", "quarter"] as Grain[]).find((g) => parsed.some((p) => p?.grain === g)) ?? "day";
    return dateAxis(rows, column, grain);
  }

  const yearColumn = candidates.find((c) => {
    const values = filled(c);
    return values.length > 0 && values.every((v) => /^(fy\s*)?(19|20)\d{2}(\s*[-/]\s*\d{2,4})?$/i.test(String(v).trim())) &&
      (TIME_NAME.test(words(c)) || new Set(values).size > 1);
  });
  const partColumn = candidates.find((c) => {
    const values = filled(c).map((v) => String(v).trim().toLowerCase());
    return values.length > 0 && (values.every((v) => month(v) > 0 && !/\d/.test(v)) || values.every((v) => /^q[1-4]$/.test(v)));
  });
  if (yearColumn && partColumn) {
    const quarters = /^q/i.test(String(filled(partColumn)[0]));
    for (const row of rows) {
      const y = Number(String(row[yearColumn]).match(/\d{4}/)?.[0]);
      const part = String(row[partColumn]).trim().toLowerCase();
      row.Period = y ? iso(y, quarters ? (Number(part[1]) - 1) * 3 + 1 : month(part)) : null;
    }
    return dateAxis(rows, "Period", quarters ? "quarter" : "month");
  }
  if (yearColumn) {
    const plain = filled(yearColumn).every((v) => /^\d{4}$/.test(String(v).trim()));
    const key = plain ? yearColumn : "_year";
    for (const row of rows) {
      const y = Number(String(row[yearColumn]).match(/\d{4}/)?.[0]);
      row[key] = Number.isFinite(y) ? y : null;
    }
    const years = rows.map((r) => r[key]).filter((v): v is number => typeof v === "number");
    return { column: yearColumn, key, type: "year", grain: "year", first: min(years), last: max(years), partial: false };
  }
  const label = partColumn ?? candidates.find((c) => /\b(period|quarter|qtr|month|week)\b/i.test(words(c)));
  if (!label) return null;
  for (const row of rows) row._order = blank(row[label]) ? null : periodOrder(row[label]) / (partColumn ? 31 : 1);
  const order = rows.map((r) => r._order).filter((v): v is number => typeof v === "number");
  return { column: label, key: "_order", type: "order", grain: /q/i.test(String(filled(label)[0])) ? "quarter" : "month", first: min(order), last: max(order), partial: false };
}
const min = (list: number[]) => list.reduce((a, b) => Math.min(a, b), Infinity);
const max = (list: number[]) => list.reduce((a, b) => Math.max(a, b), -Infinity);

function dateAxis(rows: Row[], column: string, natural: Grain): TimeAxis {
  const dates = [...new Set(rows.map((r) => r[column]).filter((v): v is string => typeof v === "string"))].sort();
  const [first, last] = [dates[0], dates[dates.length - 1]];
  const months = new Set(dates.map((d) => d.slice(0, 7))).size;
  const grain: Grain = natural !== "day" ? natural : months > 2 ? "month" : "day";
  const day = Number(last.slice(8));
  return { column, key: column, type: "date", grain, first, last, partial: natural === "day" && grain === "month" && day < daysIn(last, "month") * 0.75 };
}

export function profile(sheet: SheetData, table = "data"): Dataset {
  const source = widen(sheet);
  const rows: Row[] = source.rows.map((r) => Object.fromEntries(source.columns.map((c) => [c, blank(r[c]) ? null : r[c]])));
  const names = source.columns.filter((c) => rows.some((r) => !blank(r[c])));
  const notes: string[] = [];
  const time = findTime(rows, names);
  if (time?.column === "Period" && !names.includes("Period")) names.push("Period");

  const columns = names.map((name): Column => {
    const values = rows.map((r) => r[name]).filter((v) => !blank(v));
    const label = humanize(name);
    const text = words(name);
    const numeric = values.length > 0 && values.filter((v) => typeof v === "number").length >= values.length * 0.8;
    const distinct = new Set(values.map((v) => String(v).trim().toLowerCase())).size;
    const isTime = name === time?.column || (TIME_NAME.test(text) && !numeric && values.every((v) => readDate(v, true)));
    const isId = ID_NAME.test(text) && (distinct > Math.min(20, values.length * 0.5) || /\bid\b/i.test(text));
    const role: Role = isTime ? "time" : isId ? "id" : numeric && !(TIME_NAME.test(text) && time) ? "measure" : "dimension";
    if (role === "measure") for (const row of rows) if (typeof row[name] !== "number") row[name] = null;
    if (role === "dimension") {
      const fixed = unifySpelling(rows, name);
      if (fixed) notes.push(`${fixed} ${fixed === 1 ? "value" : "values"} in ${label} had a different spelling and ${fixed === 1 ? "was" : "were"} joined with the usual one.`);
    }
    const counts = new Map<string, number>();
    if (role === "dimension") for (const r of rows) if (!blank(r[name])) counts.set(String(r[name]), (counts.get(String(r[name])) ?? 0) + 1);
    return {
      name, label, role,
      kind: role === "measure" ? valueKind(name) : "number",
      additive: role === "measure" && !isAverageOnly(name),
      balance: role === "measure" && BALANCE.test(text),
      concept: role === "measure" ? CONCEPTS.find(([, pattern]) => pattern.test(text))?.[0] : undefined,
      values: [...counts].sort((a, b) => b[1] - a[1]).map(([v]) => v).slice(0, 5000),
      distinct, missing: rows.length - values.length,
    };
  });
  return { table, rows, columns, time, currency: detectCurrency(sheet), notes };
}
