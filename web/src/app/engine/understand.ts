/** Turns a question into a plan: what to measure, how to group it, which rows, and what kind of answer. */

import { formatNumber, humanize } from "../utils/format";
import { ALL_RATIOS, RATIOS } from "../utils/ratios";
import { CONCEPTS, words } from "../utils/table-model";
import type { Concept } from "../utils/table-model";
import { quote, text as literal } from "./database";
import { GRAMMAR, IMPORTANT, SYNONYMS, distance, normalize, stem, stems } from "./lexicon";
import { MONTHS } from "./profile";
import { readSpans, spanSql } from "./time";
import type { Column, Dataset, Filter, Grain, Group, Intent, Metric, Plan } from "./types";

const GENERIC = new Set(["name", "id", "type", "total", "amount", "value", "no", "number", "code", "method", "mode", "gross", "net", "inr", "usd", "eur", "rs", "%", "in", "the", "of"]);
const ORDER_WORDS = /\b(order|transaction|invoice|bill|booking|deal|purchase|record|row|entry|sale|visit|ticket)\b/;
const PERSON = ["customer", "salesperson", "employee", "person", "student", "patient"];
const list = (items: string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

interface Phrase { column: Column; weight: number }

/** Every way a column can be named, with how sure we are. */
function phrasesFor(set: Dataset): Map<string, Phrase> {
  const index = new Map<string, Phrase>();
  const add = (phrase: string, column: Column, weight: number) => {
    if (!phrase || (phrase.length < 3 && weight < 10)) return;
    const known = index.get(phrase);
    if (!known || known.weight < weight) index.set(phrase, { column, weight });
  };
  for (const column of set.columns) {
    if (column.role === "time") continue;
    const all = stems(words(column.name)).filter((t) => !["inr", "usd", "eur", "rs", "%", "in"].includes(t));
    const core = all.filter((t) => !GENERIC.has(t));
    const forms: Array<[string, number]> = [[all.join(" "), 10], [core.join(" "), 8]];
    if (core.length > 1) forms.push([core[core.length - 1], 5], [core[0], 4]);
    else if (all.length > 1 && !core.length) forms.push([all[all.length - 1], 5]);
    for (const [form, weight] of forms) {
      add(form, column, weight);
      const same = SYNONYMS.filter((group) => group.includes(form)).flat();
      // "Sales" the amount and "Sales Rep" the person must not be mixed up.
      for (const other of same) if (other !== form && !(column.role !== "measure" && weight < 8)) add(other, column, weight - 3);
    }
    if (column.role === "id" && core.length) for (const other of SYNONYMS.filter((g) => g.includes(core[0])).flat()) add(other, column, 5);
  }
  return index;
}

/** Fixes typing mistakes against the words this file and this app know. */
function correct(question: string, set: Dataset, phrases: Map<string, Phrase>): { text: string; fixed: string[] } {
  const names = new Set([...phrases.keys()].flatMap((p) => p.split(" ")));
  const values = new Set(set.columns.filter((c) => c.role === "dimension" && c.values.length <= 2000).flatMap((c) => c.values.flatMap(stems)));
  const fixed: string[] = [];
  const text = question.replace(/[a-z]{4,}/g, (word) => {
    if (GRAMMAR.has(word) || names.has(word) || values.has(word)) return word;
    if (CONCEPTS.some(([, p]) => p.test(word))) return word;
    const limit = word.length >= 8 ? 2 : 1;
    let best: [string, number] | null = null;
    for (const target of [...names, ...IMPORTANT, ...values]) {
      if (target.length < 4 || Math.abs(target.length - word.length) > limit) continue;
      const d = distance(word, target, limit) + (target[0] === word[0] ? 0 : 0.5);
      if (d <= limit && (!best || d < best[1])) best = [target, d];
    }
    if (!best) return word;
    fixed.push(`I read "${word}" as "${best[0]}".`);
    return best[0];
  });
  return { text, fixed };
}

class Reader {
  constructor(public text: string) {}
  /** Uses up a part of the question, so later steps do not read it again. */
  take(pattern: RegExp): RegExpExecArray | null {
    const match = pattern.exec(this.text);
    if (match) this.cover(match.index, match[0].length);
    return match;
  }
  cover(at: number, length: number) {
    this.text = this.text.slice(0, at) + this.text.slice(at, at + length).replace(/[^ ]/g, "·") + this.text.slice(at + length);
  }
}

const wordAt = (phrase: string) => new RegExp(`(?<![a-z0-9·])${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9·])`);

export function sumOf(column: Column, how?: Metric["how"]): Metric {
  const used = how ?? (column.additive ? "sum" : "avg");
  const fn = { sum: "SUM", avg: "AVG", median: "MEDIAN", min: "MIN", max: "MAX", count: "COUNT", ratio: "" }[used];
  const name = humanize(column.name);
  const short = name.replace(/\S+/g, (w) => (/^[A-Z]{2,}/.test(w) ? w : w.toLowerCase()));
  const label = { sum: name, avg: `Average ${short.replace(/^average /i, "")}`, median: `Median ${short}`, min: `Lowest ${short}`, max: `Highest ${short}`, count: `Number of ${short}`, ratio: name }[used];
  return { label, sql: `${fn}(${quote(column.name)})`, kind: column.kind, additive: used === "sum", how: used, column: column.name };
}

export function countOf(set: Dataset, column?: Column): Metric {
  if (!column) return { label: "Number of rows", sql: "COUNT(*)", kind: "number", additive: true, how: "count" };
  const name = plural(short(column));
  return { label: `Number of ${name}`, sql: `COUNT(DISTINCT ${quote(column.name)})`, kind: "number", additive: column.role === "id" && column.distinct > set.rows.length * 0.9, how: "count", column: column.name };
}
const short = (column: Column) => {
  const kept = words(column.name).split(" ").filter((w) => !/^(id|name|no|number|code)$/i.test(w)).join(" ").toLowerCase();
  return kept || column.label.toLowerCase();
};
export const plural = (word: string) => (/(s|x|ch|sh)$/.test(word) ? `${word}es` : /[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : `${word}s`);

export function mainMetric(set: Dataset): Metric | null {
  const measures = set.columns.filter((c) => c.role === "measure");
  const best = measures.find((c) => c.concept === "revenue" && c.additive) ?? measures.find((c) => c.kind === "currency" && c.additive) ?? measures.find((c) => c.additive) ?? measures[0];
  return best ? sumOf(best) : null;
}

const concept = (set: Dataset, name: Concept) => set.columns.find((c) => c.role === "measure" && c.concept === name);

/** Profit, margins and other figures that come from more than one column. */
function derived(set: Dataset, key: string): Metric | null {
  const has = (...names: Concept[]) => names.every((n) => concept(set, n));
  const s = (n: Concept) => `SUM(${quote(concept(set, n)!.name)})`;
  if (key === "net_profit" && has("revenue", "expenses")) return { label: "Net profit", sql: `${s("revenue")} - ${s("expenses")}`, kind: "currency", additive: true, how: "ratio" };
  if (key === "net_profit" && has("revenue", "cogs")) return { label: "Gross profit", sql: `${s("revenue")} - ${s("cogs")}`, kind: "currency", additive: true, how: "ratio" };
  const net = has("net_income") ? s("net_income") : has("revenue", "expenses") ? `(${s("revenue")} - ${s("expenses")})` : null;
  const gross = has("gross_profit") ? s("gross_profit") : has("revenue", "cogs") ? `(${s("revenue")} - ${s("cogs")})` : null;
  const operating = has("operating_income") ? s("operating_income") : has("ebitda") ? s("ebitda") : null;
  const of = (top: string | null, bottom: Concept, scale = "100.0 * ") => (top && has(bottom) ? `${scale}${top} / NULLIF(${s(bottom)}, 0)` : null);
  const sql: Record<string, string | null> = {
    gross_margin_pct: of(gross, "revenue"),
    operating_margin_pct: of(operating ?? (has("revenue", "expenses") ? `(${s("revenue")} - ${s("expenses")})` : null), "revenue"),
    ebitda_margin_pct: has("ebitda") ? of(s("ebitda"), "revenue") : null,
    net_profit_margin_pct: of(net, "revenue"),
    roe_pct: of(net, "equity"),
    roa_pct: of(net, "total_assets"),
    roce_pct: operating && has("total_assets", "current_liabilities") ? `100.0 * ${operating} / NULLIF(${s("total_assets")} - ${s("current_liabilities")}, 0)` : null,
    current_ratio: has("current_assets") ? of(s("current_assets"), "current_liabilities", "1.0 * ") : null,
    quick_ratio: has("current_assets", "current_liabilities") ? `1.0 * (${s("current_assets")}${has("inventory") ? ` - ${s("inventory")}` : ""}) / NULLIF(${s("current_liabilities")}, 0)` : null,
    debt_to_equity: has("total_debt") ? of(s("total_debt"), "equity", "1.0 * ") : null,
    interest_coverage: of(operating, "interest_expense", "1.0 * "),
    asset_turnover: has("revenue") ? of(s("revenue"), "total_assets", "1.0 * ") : null,
    inventory_days: has("inventory") ? of(s("inventory"), "cogs", "365.0 * ") : null,
    receivable_days: has("receivables") ? of(s("receivables"), "revenue", "365.0 * ") : null,
    payable_days: has("payables") ? of(s("payables"), "cogs", "365.0 * ") : null,
    eps: has("eps") ? `AVG(${quote(concept(set, "eps")!.name)})` : net && has("shares") ? `1.0 * ${net} / NULLIF(${s("shares")}, 0)` : null,
    pe_ratio: null,
    gross_profit: gross,
  };
  if (!sql[key]) return null;
  return { label: humanize(key), sql: sql[key]!, kind: /_pct$/.test(key) ? "percent" : key === "gross_profit" || key === "eps" ? "currency" : "number", additive: key === "gross_profit", how: "ratio" };
}

export function ratioMetrics(set: Dataset): Metric[] {
  return RATIOS.map((r) => derived(set, r.key)).filter((m): m is Metric => m !== null);
}

const INTENTS: Array<[Intent, RegExp]> = [
  ["why", /\bwhy\b|\breason\b|\bcaused?\b|\bdriver\b|\bdriving\b|\bdriven\b|what (happened|changed)|\bexplain (the|this|that)\b|\bbehind\b|\bresponsible\b/],
  ["quality", /\b(missing|null|blank|empty|duplicate)\b|data quality|\bclean\b/],
  ["columns", /\b(what|which|show|list) (are )?(the |all )?(column|field)|\bstructure\b|\bschema\b|what (can|could|should) i ask|what (is|does) (in )?(this|the|my) (data|file|table|sheet)/],
  ["relate", /\bcorrelat|\brelationship\b|\brelation\b|\brelated\b|\baffect|\bimpact|\binfluence|\bdepend|\beffect of\b/],
  ["outliers", /\boutlier\b|\banomal|\bunusual\b|\babnormal\b|\bstrange\b|\bsuspicious\b|\bspike\b|\bweird\b|\bodd\b/],
  ["spread", /\bdistribut|\bhistogram\b|\bspread\b|\brange of\b/],
  ["pareto", /\b80 ?\/? ?20\b|\bpareto\b|how many \w+ (make up|account for|bring|generate|contribute)/],
  ["forecast", /\bforecast|\bpredict|\bprojected\b|\bprojection\b|\bnext (\d+ )?(year|month|quarter|week|day)\b|\bfuture\b|\bexpect(ed)?\b/],
  ["cagr", /\bcagr\b|\bcompound(ed)?\b/],
  ["running", /\b(running|cumulative|rolling)\b/],
  ["share", /\bpercentage of\b|\bpercent of\b|% of\b|\bshare\b|\bproportion\b|\bcontribut|\bwhat (percentage|percent|%)\b|\bbreakdown\b|\bsplit\b/],
  ["compare", /\bcompar|\bversus\b|\bvs\b|\bdifference\b|\bagainst\b|\bgap\b/],
  ["growth", /\bgrowth\b|\bgr[eo]w|\byoy\b|\bmom\b|\bqoq\b|\byear (over|on) year\b|\bmonth (over|on) month\b|\bchanged?\b|\bincreas|\bdecreas|\bro[su]e\b|\brise\b|\bfell\b|\bfall|\bdrop|\bdeclin|\bimprove/],
  ["rank", /\b(highest|lowest|maximum|minimum|max|min|most|least|best|worst|top|bottom|largest|smallest|biggest|greatest|fewest|cheapest|costliest|expensive|busiest|popular|peak|slowest|weakest|quietest|strongest)\b/],
  ["trend", /\btrend\b|\bover time\b|\bover the (year|month)\b|\bprogress|\bhistory\b|\b(month|year|week|quarter|day) by (month|year|week|quarter|day)\b/],
  ["overview", /\boverview\b|\bsummar|\binsight\b|\bhighlight\b|\bkey (finding|point|takeaway)|\banaly[sz]e\b|\banalysis\b|\btell me (about|something)\b|\binteresting\b|\bimportant\b|\bhow (is|are|was) (the |my |our )?(business|company|thing|we)\b/],
];

const GRAINS: Array<[Grain, string]> = [["weekday", "weekday|day of (?:the )?week|week ?day"], ["day", "daily|day|date"], ["week", "weekly|week"], ["month", "monthly|month"], ["quarter", "quarterly|quarter"], ["year", "yearly|annually|annual|year"]];
const LEAD = "by|per|each|every|which|what|across|wise|over|for each|for every|for all";

function readGrain(r: Reader, set: Dataset, intent: Intent): Grain | null {
  if (!set.time) return null;
  for (const [grain, names] of GRAINS) {
    const adverb = names.split("|")[0];
    const pattern = new RegExp(
      `(?<![a-z])(?:(?:${LEAD})(?: of)?(?: the)? (?:\\w+ )?(?:${names})|(?:top|bottom|best|worst|highest|lowest|busiest|peak) (?:\\d+ )?(?:${names})|${adverb === "day" ? "daily" : adverb}|(?:${names}) wise|(?:${names}) (?:with|where|having)|(?:${names}) (?:over|on|by) (?:${names}))(?![a-z])`,
    );
    const match = pattern.exec(r.text);
    // "in the last month" is a filter, not a grouping.
    if (match && !/\b(last|this|next|previous) /.test(match[0])) {
      r.cover(match.index, match[0].length);
      return grain;
    }
  }
  // "Highest profit day": the word in the middle is still needed.
  const best = /\b(?:best|worst|highest|lowest|top|most) (\w+) (day|week|month|quarter|year)(?![a-z])/.exec(r.text);
  if (best) {
    r.cover(best.index + best[0].length - best[2].length, best[2].length);
    return best[2] as Grain;
  }
  if (/\bmom\b/.test(r.text)) return "month";
  if (/\byoy\b/.test(r.text)) return "year";
  if (/\bqoq\b/.test(r.text)) return "quarter";
  if (r.take(/^ when /)) return set.time.grain;
  return ["trend", "running", "cagr", "forecast"].includes(intent) ? set.time.grain : null;
}

const NUMBER = "(\\d+(?:\\.\\d+)?)";
const COMPARE: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  [new RegExp(`\\bbetween ${NUMBER} (?:and|to) ${NUMBER}(?!\\d)`), (m) => `BETWEEN ${m[1]} AND ${m[2]}`],
  [new RegExp(`\\b(?:at least|minimum|not less than) ${NUMBER}`), (m) => `>= ${m[1]}`],
  [new RegExp(`${NUMBER} or more`), (m) => `>= ${m[1]}`],
  [new RegExp(`\\b(?:at most|up to|not more than) ${NUMBER}`), (m) => `<= ${m[1]}`],
  [new RegExp(`\\b(?:above|over|more than|greater than|higher than|exceed|exceeding|bigger than) ${NUMBER}`), (m) => `> ${m[1]}`],
  [new RegExp(`\\b(?:below|under|less than|lower than|fewer than|smaller than) ${NUMBER}`), (m) => `< ${m[1]}`],
];

interface Mention { at: number; end: number; column: Column; weight: number }

export function understand(input: string, set: Dataset, before?: Plan | null): Plan {
  const phrases = phrasesFor(set);
  const { text: question, fixed } = correct(normalize(input), set, phrases);
  const r = new Reader(question);
  const notes = [...fixed];

  // 1. The kind of answer.
  const bare = COMPARE.reduce((q, [p]) => q.replace(p, " "), question);
  const found = INTENTS.filter(([, p]) => p.test(bare)).map(([i]) => i);
  let intent: Intent | null = found[0] ?? null;
  if (intent === "growth" && found.includes("rank") && !/\bgr[eo]w|growth|increas|decreas|chang|fell|fall|drop|declin|improve/.test(question)) intent = "rank";
  if (ALL_RATIOS.test(question)) intent = "ratios";

  // 2. When.
  const grain = readGrain(r, set, intent ?? "value");
  const time = readSpans(r, set);
  notes.push(...time.notes);

  // 3. Names of things: columns first, longest first.
  const mentions: Mention[] = [];
  const values: Array<{ at: number; end: number; column: Column; value: string }> = [];
  const conditions: Array<{ at: number; end: number; sql: string }> = [];
  for (const [pattern, write] of COMPARE) for (let m = r.take(pattern); m; m = r.take(pattern)) conditions.push({ at: m.index, end: m.index + m[0].length, sql: write(m) });

  const ratio = RATIOS.find((x) => x.asks.test(question) && !set.columns.some((c) => c.role === "measure" && x.asks.test(words(c.name))));
  const metrics: Metric[] = [];
  if (ratio && intent !== "ratios") {
    const metric = derived(set, ratio.key);
    if (metric) {
      metrics.push(metric);
      r.take(new RegExp(ratio.asks.source, "i"));
      r.take(/\b(net )?profit\b|\bgross\b/);
    } else notes.push(`!${humanize(ratio.key)} cannot be worked out from this file. It needs ${ratio.needs}.`);
  }

  // Values win over columns only when they are more specific: "sales team" against "sales".
  const valuePhrases = set.columns
    .filter((c) => c.role === "dimension" && c.values.length <= 5000)
    .flatMap((column) => column.values.map((value) => ({ column, value, phrase: stems(value).join(" ") })))
    .filter((v) => v.phrase.length > 1 && !/^[\d. ]+$/.test(v.phrase) && question.includes(v.phrase))
    .sort((a, b) => b.phrase.length - a.phrase.length);
  for (const v of valuePhrases) {
    const known = phrases.get(v.phrase);
    if (GRAMMAR.has(v.phrase) && !SYNONYMS.some((g) => g.includes(v.phrase)) && !/^(online|offline|new|old)$/.test(v.phrase)) continue;
    if (known && known.weight >= 7) continue;
    const m = wordAt(v.phrase).exec(r.text);
    if (!m) continue;
    r.cover(m.index, m[0].length);
    values.push({ at: m.index, end: m.index + m[0].length, column: v.column, value: v.value });
  }
  for (const [phrase, { column, weight }] of [...phrases].sort((a, b) => b[0].length - a[0].length || b[1].weight - a[1].weight)) {
    for (let m = wordAt(phrase).exec(r.text); m; m = wordAt(phrase).exec(r.text)) {
      r.cover(m.index, m[0].length);
      mentions.push({ at: m.index, end: m.index + m[0].length, column, weight });
    }
  }
  // Business words for columns with other names: "turnover" for a Sales column.
  const missing: Concept[] = [];
  for (const [name, pattern] of CONCEPTS) {
    const m = new RegExp(pattern.source.replace(/\\b/g, "(?:\\b)"), "i").exec(r.text);
    if (!m || /^\s*$/.test(m[0])) continue;
    const column = concept(set, name);
    if (column) mentions.push({ at: m.index, end: m.index + m[0].length, column, weight: 6 });
    else if (name === "net_income" && derived(set, "net_profit")) {
      const profit = derived(set, "net_profit")!;
      metrics.push(profit);
      notes.push(`The file has no profit column, so profit is ${profit.sql.replace(/SUM\("([^"]+)"\)/g, "$1").replace("-", "minus")}.`);
    } else if (name === "gross_profit" && derived(set, "gross_profit")) metrics.push(derived(set, "gross_profit")!);
    else missing.push(name);
    r.cover(m.index, m[0].length);
  }
  // Part of a longer value: "laptop" finds "Dell Laptop 14".
  for (const m of r.text.matchAll(/(?<![a-z0-9·])[a-z][a-z0-9]{2,}(?![a-z0-9·])/g)) {
    if (GRAMMAR.has(m[0])) continue;
    const column = set.columns.find((c) => c.role === "dimension" && c.values.length <= 5000 && c.values.some((v) => stems(v).includes(m[0])));
    if (!column) continue;
    for (const value of column.values.filter((v) => stems(v).includes(m[0]))) values.push({ at: m.index, end: m.index + m[0].length, column, value });
    r.cover(m.index, m[0].length);
  }
  mentions.sort((a, b) => a.at - b.at);

  // 4. Rows to keep.
  const where: Filter[] = [];
  for (const column of new Set(values.map((v) => v.column))) {
    const mine = values.filter((v) => v.column === column);
    const names = [...new Set(mine.map((v) => v.value))];
    const lead = question.slice(Math.max(0, Math.min(...mine.map((v) => v.at)) - 22), Math.min(...mine.map((v) => v.at)));
    const not = /\b(except|excluding|exclude|not|without|other than|besides|ignoring|ignore|remove|but not)( in| for| the| from)*\s*$/.test(lead);
    where.push({
      column: column.name, values: not ? undefined : names,
      label: `${not ? "not " : ""}${list(names.slice(0, 4))}${names.length > 4 ? ` and ${names.length - 4} more` : ""}`,
      sql: names.length === 1 ? `${quote(column.name)} ${not ? "<>" : "="} ${literal(names[0])}` : `${quote(column.name)} ${not ? "NOT IN" : "IN"} (${names.map(literal).join(", ")})`,
    });
  }
  const weekday = set.time?.type === "date" ? /\b(weekend|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.exec(r.text) : null;
  if (weekday) {
    r.cover(weekday.index, weekday[0].length);
    const day = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].indexOf(weekday[1]);
    where.push({ column: "weekday", label: day < 0 ? "weekends" : `${weekday[1][0].toUpperCase()}${weekday[1].slice(1)}s`, sql: `strftime('%w', ${quote(set.time!.key)}) IN (${day < 0 ? "'0', '6'" : `'${day}'`})` });
  }

  // 5. What to count or add up.
  const counting = /\b(how many|number of|count of|no of|total number of)\b/.exec(question);
  const most = /\b(most|fewest|highest number of|maximum number of|least) (?:number of )?(\w+)/.exec(question);
  const measures = mentions.filter((m) => m.column.role === "measure");
  const things = mentions.filter((m) => m.column.role !== "measure");
  let counted: Mention | null = null;
  /** An order, an employee: one of these is one row. */
  const isRow = (c: Column) => c.role !== "measure" && c.role !== "time" && set.rows.length > 5 && c.distinct >= set.rows.length * 0.9;
  const idColumn = set.columns.find((c) => c.role === "id" && ORDER_WORDS.test(stems(words(c.name)).join(" ")));
  if (counting) counted = things.find((m) => m.at >= counting.index && m.at - (counting.index + counting[0].length) < 14) ?? null;
  else if (most && !measures.length) counted = things.find((m) => question.slice(m.at, m.end).startsWith(most[2])) ?? null;
  // "Customers with more than 40 orders": the number belongs to the word after it.
  const tally = things.find((m) => m.column.role === "id" && conditions.some((x) => m.at - x.end >= 0 && m.at - x.end < 3)) ?? null;
  if (tally && things.length > 1) counted = tally;
  if (counted && !values.some((v) => v.column === counted!.column && v.at < counted!.at + 20)) metrics.push(countOf(set, counted.column));
  else counted = null;
  // "The largest order" is one row, not a count of orders.
  const single = things.find((m) => isRow(m.column) && /\b(largest|biggest|smallest|highest|lowest|top|top \d+|bottom \d+|best)\s*$/.test(question.slice(0, m.at)) && !/\b(number|count)\b/.test(question));

  const HOW: Array<[Metric["how"], RegExp]> = [["avg", /\b(average|avg|mean|typical|ausat)\b/], ["median", /\bmedian\b/], ["sum", /\b(total|sum|overall|combined)\b/]];
  let carried: Metric["how"] | undefined;
  for (const [i, m] of measures.entries()) {
    const lead = question.slice(i ? measures[i - 1].end : 0, m.at);
    const how = HOW.filter(([, p]) => p.test(lead)).pop()?.[0];
    if (how) carried = how;
    const use = carried === "sum" && !m.column.additive ? undefined : carried;
    if (!metrics.some((x) => x.column === m.column.name)) metrics.push(sumOf(m.column, use));
  }
  const main = mainMetric(set);
  const size = /\b(aov|(order|bill|ticket|basket|purchase|invoice) (size|value|amount))\b|\b(average|avg|mean) (order|bill|ticket|basket|purchase|invoice)\b/.exec(question);
  const extreme = /\b(highest|lowest|maximum|minimum|max|min|largest|smallest|median)\b/.test(question);
  if (size && extreme && main?.column) {
    metrics.splice(0, metrics.length, /\bmedian\b/.test(question) ? sumOf(set.columns.find((c) => c.name === main.column)!, "median") : main);
    counted = things.find((m) => m.column === idColumn) ?? counted;
  } else if (size && main?.column) {
    const orders = idColumn ? `COUNT(DISTINCT ${quote(idColumn.name)})` : "COUNT(*)";
    metrics.splice(0, metrics.length, { label: "Average order value", sql: `1.0 * ${main.sql} / ${orders}`, kind: main.kind, additive: false, how: "ratio" });
    counted = things.find((m) => m.column === idColumn) ?? counted;
  }
  // "sales per customer" is one figure; "sales per region" is a table.
  const minus = /\bminus\b|\bless\b(?! than)/.exec(question);
  if (minus && measures.length === 2 && metrics.length === 2 && measures[0].at < minus.index && measures[1].at > minus.index) {
    const [a, b] = metrics;
    metrics.splice(0, 2, { label: `${a.label} minus ${b.label.toLowerCase()}`, sql: `${a.sql} - ${b.sql}`, kind: a.kind, additive: a.additive && b.additive, how: "ratio" });
  }
  const per = /\bper (\w+)/.exec(question);
  const perThing = per && things.find((m) => m.at === per.index + 4 && (m.column.role === "id" || /\baverage\b/.test(question)) && m.column !== counted?.column);
  if (perThing && metrics[0] && metrics[0].how !== "ratio") {
    const base = metrics[0].column ? sumOf(set.columns.find((c) => c.name === metrics[0].column)!, metrics[0].how === "avg" ? "sum" : metrics[0].how) : metrics[0];
    metrics.splice(0, metrics.length, { label: `${base.label} per ${short(perThing.column)}`, sql: `1.0 * ${base.sql} / COUNT(DISTINCT ${quote(perThing.column.name)})`, kind: base.kind, additive: false, how: "ratio" });
  }

  // 6. Groups.
  const groups: Group[] = [];
  const labelsFilter = (m: Mention) => values.some((v) => v.column === m.column && (Math.abs(v.end - m.at) < 3 || Math.abs(m.end - v.at) < 3));
  for (const m of things) {
    if (m === counted || m === perThing || (m === single && m.column.role === "id") || m.column.role === "time" || labelsFilter(m)) continue;
    if (m.column.role === "id" && !/\b(by|per|each|which|what|top \d*|every)\s*$/.test(question.slice(0, m.at))) {
      // "orders above 5000": the id only names the rows.
      if (!metrics.length && !conditions.length) metrics.push(countOf(set, m.column));
      continue;
    }
    if (!groups.some((g) => g.type === "column" && g.column === m.column.name)) groups.push({ type: "column", column: m.column.name, label: short(m.column) });
  }
  if (/\bwho\b/.test(question) && !groups.length) {
    const roles = /\b(bought|buy|spent|spend|ordered)\b/.test(question) ? ["customer"] : ["salesperson", "employee", ...PERSON];
    const person = roles.flatMap((x) => SYNONYMS.find((g) => g.includes(x)) ?? [x]).map((x) => phrases.get(x)?.column).find((c) => c && c.role !== "measure");
    if (person) groups.push({ type: "column", column: person.name, label: short(person) });
  }
  if (grain && set.time) groups.unshift({ type: "time", grain: fit(grain, set, notes), label: grain });

  // "Top product in each region"
  let each: Group | undefined;
  if (groups.length === 2 && intent === "rank") {
    const mark = /\b(each|every|per|by)\b/.exec(question);
    const after = mark && things.find((m) => m.at > mark.index);
    each = groups.find((g) => (g.type === "time" ? !after : g.column === after?.column.name));
    if (each) groups.splice(groups.indexOf(each), 1);
  }

  // 7. Defaults and checks.
  const amount = /\b(sold|sell|selling|earned|earn|made|make|generate|brought|bring|business|perform|performing|performance|spent|doing)\b/.test(question);
  const units = set.columns.find((c) => c.role === "measure" && stems(words(c.name)).some((t) => ["quantity", "qty", "unit"].includes(t)));
  if (!metrics.length && counting) metrics.push(units && amount ? sumOf(units) : countOf(set, idColumn));
  if (!metrics.length && units && /\b(popular|best sell|best selling|most sold)\b/.test(question)) metrics.push(sumOf(units));
  if (!metrics.length && /\border\b/.test(question) && !conditions.length && !where.length && !intent) metrics.push(countOf(set, idColumn));

  const having: string[] = [];
  for (const condition of conditions) {
    const near = measures.length ? [...measures].sort((a, b) => Math.abs(a.at - condition.at) - Math.abs(b.at - condition.at))[0].column : null;
    const count = metrics.find((m) => m.how === "count");
    // "How many orders above 50,000" looks at the amount; "regions with over 100 orders" at the count.
    const target = near && !tally ? sumOf(near) : count && groups.length ? count : main;
    if (!target) continue;
    const perGroup = groups.length > 0 && Boolean(tally || !groups.every((g) => g.type === "column" && isRow(set.columns.find((c) => c.name === g.column)!))) && (target.how === "count" || groups.some((g) => g.type === "time") || /\b(which|with|having|where|list|show|that|whose)\b/.test(question.slice(0, condition.at)));
    if (perGroup) having.push(`${target.sql} ${condition.sql}`);
    else if (target.column && target.how !== "count") where.push({ column: `#${target.column}`, label: `${humanize(target.column).toLowerCase()} ${say(condition.sql, target, set.currency)}`, sql: `${quote(target.column)} ${condition.sql}` });
  }

  const nth = /\b(second|third|fourth|fifth|2nd|3rd|4th|5th)\b/.exec(question);
  const top = /\b(?:top|bottom|best|worst|highest|lowest|largest|smallest|biggest|first|last)\s+(\d{1,3})\b(?! (?:day|week|month|quarter|year))|\b(\d{1,3}) (?:best|worst|highest|lowest|largest|smallest|biggest|top|most|least|cheapest)\b/.exec(question);
  const several = /\b(largest|biggest|highest|smallest|lowest|top|best) (orders|sales|transactions|deals|invoices|bills|purchases)\b/i.test(input) && !groups.length;
  const limit = top ? Number(top[1] ?? top[2]) : several ? 5 : /\btop\b/.test(question) && groups.length && !each ? 5 : null;
  if (nth && intent === "rank") notes.push(`#${{ second: 2, third: 3, fourth: 4, fifth: 5 }[nth[1]] ?? Number(nth[1][0])}`);
  const low = /\b(lowest|minimum|min|worst|least|bottom|smallest|fewest|cheapest|slowest|weakest|quietest)\b/.test(bare) || (intent === "growth" && /\b(fell|fall|drop|declin|decreas)/.test(question));
  const horizon = Number(/\bnext (\d+)\b/.exec(question)?.[1] ?? (/\bnext year\b/.test(question) && set.time?.grain === "month" ? 12 : /\bnext quarter\b/.test(question) && set.time?.grain === "month" ? 3 : 1));

  const unknown = [...r.text.matchAll(/(?<![a-z0-9·])[a-z\p{Script=Devanagari}]{3,}(?![a-z0-9·])/gu)].map((m) => m[0]).filter((w) => !GRAMMAR.has(w) && !MONTHS.includes(w));
  for (const name of missing) if (!metrics.length) notes.push(`!${humanize(name)} was not found in this file. It has ${list(set.columns.filter((c) => c.role === "measure").slice(0, 8).map((c) => c.label))}.`);

  const price = set.columns.find((c) => c.role === "measure" && /\b(price|rate|mrp)\b/i.test(words(c.name)));
  if (!measures.length && price && /\b(cheap|cheapest|costliest|expensive|priciest)\b/.test(question)) metrics.splice(0, metrics.length, sumOf(price));
  const amounts: Intent[] = ["outliers", "spread"];
  if (single && single.column.role === "id" && !measures.length && main) metrics.splice(0, metrics.length, main);
  if (intent && amounts.includes(intent) && main && !measures.length && !groups.length) metrics.splice(0, metrics.length, main);

  const pairOf = where.find((f) => (f.values?.length ?? 0) > 1);
  if (intent === "growth" && !groups.length && pairOf) groups.push({ type: "column", column: pairOf.column, label: pairOf.column });

  // "Employees in Mumbai", "orders over 1 lakh": a list of rows.
  const about = things.find((m) => isRow(m.column)) ?? (/\bwho\b/.test(question) ? things[0] : undefined);
  const near = measures.every((m) => conditions.some((x) => Math.abs(x.at - m.end) < 16));
  const asksRows = !intent && !counting && !tally && near && !groups.some((g) => g.type === "time") && (conditions.length > 0 || where.length > 0 || time.spans.length > 0)
    && ((about && isRow(about.column) && !/\b(by|per|each|which|top|bottom)\b/.test(question)) || (/\bwho\b/.test(question) && conditions.length > 0 && groups.some((g) => g.type === "column" && isRow(set.columns.find((c) => c.name === g.column)!))));

  let plan: Plan = {
    intent: asksRows ? "rows" : (intent ?? "value"), metrics: metrics.slice(0, 4), groups: groups.slice(0, 2), each, where, having, spans: time.spans,
    direction: low ? "ASC" : "DESC", limit, horizon: Math.min(24, Math.max(1, horizon)), notes, unknown,
  };

  // 8. "And in the North?" carries on from the last question.
  const follows = before && (/^ (and|what about|how about|only|just|now|same|also|then|but|break|split|for|in|why|as|instead|exclud|except|without|by|compare (it|that|this))\b/.test(question) || /\b(it|that|those|them|same)\b/.test(question));
  if (follows && !metrics.length && !notes.some((n) => n.startsWith("!"))) {
    const changed = new Set(where.map((f) => f.column));
    const kept = before.where.filter((f) => !changed.has(f.column));
    const useIntent = intent ?? (groups.length || before.intent === "why" ? (before.intent === "rank" && !before.groups.length ? "value" : before.intent === "why" ? "value" : before.intent) : before.intent);
    plan = {
      ...plan, intent: useIntent, metrics: before.metrics, where: [...kept, ...where],
      groups: groups.length ? groups : useIntent === "why" ? [] : before.groups.filter((g) => g.type === "time" || !where.some((f) => f.column === g.column && f.values?.length === 1)),
      spans: time.spans.length ? time.spans : before.spans,
      direction: found.includes("rank") ? plan.direction : before.direction, limit: limit ?? (groups.length ? null : before.limit),
      having: having.length ? having : groups.length ? [] : before.having,
    };
    if (plan.intent === "forecast" && !plan.groups.length && set.time) plan.groups = [{ type: "time", grain: set.time.grain, label: set.time.grain }];
  }

  if (!plan.metrics.length && !["columns", "quality", "overview", "ratios"].includes(plan.intent) && main) {
    const useful = intent || groups.length || where.length || amount || (time.spans.length && !unknown.length);
    if ((/\b(show|list|see|display|give|which)\b/.test(question) || (conditions.length && !counting)) && (conditions.length || /\b(row|data|record|entry|order|transaction|table|everything|detail)\b/.test(question)) && !groups.length && !intent) plan.intent = "rows";
    else if (useful) plan.metrics = [main];
    else plan.intent = "help";
  } else if (conditions.length && !groups.length && !intent && (/\b(show|list|which|display|find)\b/.test(question) || (!metrics.length && !counting))) plan.intent = "rows";
  if (!main && !["columns", "quality", "rows"].includes(plan.intent)) plan.metrics = [countOf(set)];
  if (plan.intent === "overview" && (plan.metrics.length || plan.groups.length) && !before) plan.intent = plan.groups.length ? "value" : "overview";
  return plan;
}

const say = (sql: string, m: Metric, currency: string | null) =>
  sql.replace(/\d+(\.\d+)?/g, (n) => formatNumber(Number(n), m.kind, currency))
    .replace(/^BETWEEN (\S+) AND (\S+)$/, "from $1 to $2").replace(/^>= /, "at least ").replace(/^<= /, "at most ").replace(/^> /, "above ").replace(/^< /, "below ");

/** Data by month cannot be shown by day. */
function fit(grain: Grain, set: Dataset, notes: string[]): Grain {
  const time = set.time!;
  const order: Grain[] = ["day", "week", "month", "quarter", "year"];
  if (time.type === "date") {
    const daily = set.rows.some((r) => typeof r[time.key] === "string" && !String(r[time.key]).endsWith("-01"));
    if (daily || (order.indexOf(grain) >= order.indexOf(time.grain) && grain !== "weekday")) return grain;
  } else if (grain === time.grain) return grain;
  if (grain !== time.grain) notes.push(`The file only has figures by ${time.grain}, so that is what you see.`);
  return time.grain;
}

export { spanSql, stem };
