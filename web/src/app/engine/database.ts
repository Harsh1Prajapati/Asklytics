/** Runs real SQL on the file, inside the browser. Nothing is sent to a server. */

import type { Database, SqlJsStatic } from "sql.js";

import type { UploadedData } from "../types/data";
import { profile } from "./profile";
import { median } from "./stats";
import type { Dataset, Row } from "./types";

let library: Promise<SqlJsStatic> | null = null;

async function load(): Promise<SqlJsStatic> {
  const { default: initSqlJs } = await import("sql.js");
  // Tests run in Node, where the package finds its own file.
  if (typeof window === "undefined" || import.meta.env?.MODE === "test") return initSqlJs();
  const { default: url } = await import("sql.js/dist/sql-wasm.wasm?url");
  return initSqlJs({ locateFile: () => url });
}

export const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
export const text = (value: string) => `'${value.replace(/'/g, "''")}'`;

export interface Session {
  datasets: Dataset[];
  run: (sql: string) => Row[];
}

const sessions = new WeakMap<UploadedData, Promise<Session>>();

export function openSession(data: UploadedData): Promise<Session> {
  const known = sessions.get(data);
  if (known) return known;
  const opening = open(data);
  sessions.set(data, opening);
  return opening;
}

async function open(data: UploadedData): Promise<Session> {
  library ??= load();
  const SQL = await library;
  const db = new SQL.Database();
  addFunctions(db);
  const used = new Set<string>();
  const datasets = data.sheets.map((sheet, i) => {
    let table = data.sheets.length === 1 ? "data" : sheet.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^(\d)/, "s$1") || `sheet${i + 1}`;
    while (used.has(table)) table += "_";
    used.add(table);
    return profile(sheet, table);
  });
  for (const set of datasets) store(db, set);
  return {
    datasets,
    run(sql) {
      const [result] = db.exec(sql);
      return result ? result.values.map((v) => Object.fromEntries(result.columns.map((c, i) => [c, v[i] as Row[string]]))) : [];
    },
  };
}

function store(db: Database, set: Dataset) {
  const names = [...new Set([...set.columns.map((c) => c.name), ...(set.time ? [set.time.key] : [])])];
  const numeric = (name: string) => set.columns.find((c) => c.name === name)?.role === "measure" || (name === set.time?.key && set.time.type !== "date");
  db.run(`CREATE TABLE ${quote(set.table)} (${names.map((n) => `${quote(n)} ${numeric(n) ? "REAL" : "TEXT"}`).join(", ")})`);
  const insert = db.prepare(`INSERT INTO ${quote(set.table)} VALUES (${names.map(() => "?").join(", ")})`);
  db.run("BEGIN");
  for (const row of set.rows) insert.run(names.map((n) => row[n] ?? null));
  db.run("COMMIT");
  insert.free();
}

interface Aggregate {
  init: () => number[];
  step: (list: number[], value: unknown) => number[];
  finalize: (list: number[]) => number | null;
}

/** SQLite has no median of its own. */
function addFunctions(db: Database) {
  const middle: Aggregate = {
    init: () => [],
    step: (list, value) => {
      if (typeof value === "number") list.push(value);
      return list;
    },
    finalize: (list) => (list.length ? median(list) : null),
  };
  (db as unknown as { create_aggregate: (name: string, parts: Aggregate) => void }).create_aggregate("MEDIAN", middle);
}

/** Lets people edit the SQL themselves: one read-only SELECT at a time. */
export function checkSql(sql: string): string | null {
  const bare = sql.trim().replace(/;\s*$/, "");
  if (!/^(select|with)\b/i.test(bare)) return "Only SELECT queries can be run.";
  if (/;/.test(bare.replace(/'(?:[^']|'')*'/g, ""))) return "Run one query at a time.";
  if (/\b(insert|update|delete|drop|alter|create|attach|pragma|replace)\b/i.test(bare.replace(/'(?:[^']|'')*'|"[^"]*"/g, ""))) return "Only queries that read data can be run.";
  return null;
}
