/** Reads "last 3 months", "Q2 2024", "since March" or "2022 to 2024" and turns it into a range. */

import { quote } from "./database";
import { MONTHS } from "./profile";
import type { Dataset, Grain, Span, TimeAxis } from "./types";

interface Text { text: string; take: (pattern: RegExp) => RegExpExecArray | null }

const two = (n: number) => String(n).padStart(2, "0");
const NAME = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const YEAR = "(?:19|20)\\d{2}";
const POINT = `(?:\\d{4}~\\d{2}~\\d{2}|(?:\\d{1,2}(?:st|nd|rd|th)? )?(?:${NAME})(?: \\d{1,2}(?:st|nd|rd|th)?(?= ${YEAR}))?(?: (?:of |in )?${YEAR})?|(?:q[1-4]|h[12]|(?:first|second|third|fourth|1st|2nd|3rd|4th|last) (?:quarter|half))(?: (?:of |in )?(?:fy ?)?${YEAR})?|(?:fy ?)?${YEAR}(?:-\\d{2,4})?|fy ?\\d{2})`;
const ORDINAL: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, "1st": 1, "2nd": 2, "3rd": 3, "4th": 4, last: 4 };

export function shift(date: string, grain: Grain, by: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const step = { day: [0, 0, by], week: [0, 0, 7 * by], month: [0, by, 0], quarter: [0, 3 * by, 0], year: [by, 0, 0], weekday: [0, 0, by] }[grain];
  const next = new Date(Date.UTC(y + step[0], m - 1 + step[1], d + step[2]));
  return next.toISOString().slice(0, 10);
}

/** First day of the period a date falls in. */
export function startOf(date: string, grain: Grain): string {
  const [y, m] = date.split("-").map(Number);
  if (grain === "year") return `${y}-01-01`;
  if (grain === "quarter") return `${y}-${two(Math.floor((m - 1) / 3) * 3 + 1)}-01`;
  if (grain === "month") return `${y}-${two(m)}-01`;
  if (grain === "week") return shift(date, "day", -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
  return date;
}

export function periodName(value: unknown, grain: Grain): string {
  const text = String(value);
  if (grain === "weekday" && /^[0-6]$/.test(text)) return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][Number(text)];
  const m = text.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
  if (m) {
    const month = MONTHS[Number(m[2]) - 1];
    const name = `${month[0].toUpperCase()}${month.slice(1)} ${m[1]}`;
    return m[3] ? `${Number(m[3])} ${name}` : name;
  }
  return text.replace(/^(\d{4})-(Q\d)$/, "$2 $1").replace(/^(\d{4})\.0$/, "$1");
}

export function grainOf(span: Span): Grain | null {
  if (typeof span.from !== "string") return "year";
  return (["day", "month", "quarter", "year"] as Grain[]).find((g) => startOf(span.from as string, g) === span.from && shift(span.from as string, g, 1) === span.to) ?? null;
}

export function spanSql(axis: TimeAxis, span: Span): string {
  const key = quote(axis.key);
  if (axis.type === "date") return `${key} >= '${span.from}' AND ${key} < '${span.to}'`;
  const [from, to] = [Number(span.from), Number(span.to) - 1];
  return from === to ? `${key} = ${from}` : `${key} BETWEEN ${from} AND ${to}`;
}

/** The period of the same length just before this one. */
export function previous(axis: TimeAxis, span: Span): Span {
  if (axis.type !== "date") {
    const size = Number(span.to) - Number(span.from);
    return { label: size === 1 ? String(Number(span.from) - 1) : `the ${size} before`, from: Number(span.from) - size, to: span.from };
  }
  const grain = grainOf(span);
  if (grain) {
    const from = shift(span.from as string, grain, -1);
    return { label: nameOf(from, grain), from, to: span.from };
  }
  const days = Math.round((Date.parse(span.to as string) - Date.parse(span.from as string)) / 864e5);
  const months = (Number(String(span.to).slice(0, 4)) - Number(String(span.from).slice(0, 4))) * 12 + Number(String(span.to).slice(5, 7)) - Number(String(span.from).slice(5, 7));
  const whole = String(span.from).endsWith("-01") && String(span.to).endsWith("-01");
  const from = whole ? shift(span.from as string, "month", -months) : shift(span.from as string, "day", -days);
  return { label: whole ? `the ${months} months before` : `the ${days} days before`, from, to: span.from };
}

export function nameOf(date: string, grain: Grain): string {
  if (grain === "year") return date.slice(0, 4);
  if (grain === "quarter") return `Q${Math.floor((Number(date.slice(5, 7)) + 2) / 3)} ${date.slice(0, 4)}`;
  if (grain === "month") return periodName(date.slice(0, 7), "month");
  if (grain === "week") return `the week of ${periodName(date, "day")}`;
  return periodName(date, "day");
}

/** One period named in the question. */
function point(text: string, axis: TimeAxis, years: number[], notes: string[]): Span | null {
  const y = Number(text.match(new RegExp(YEAR))?.[0] ?? (text.match(/^fy ?(\d{2})$/) ? 2000 + Number(text.match(/\d{2}$/)![0]) : NaN));
  const latest = years[years.length - 1];
  const month = text.match(new RegExp(`(?:^| )(${NAME})(?= |$)`))?.[1];
  const monthNo = month ? MONTHS.indexOf(month.slice(0, 3)) + 1 : 0;

  if (axis.type === "order") {
    if (monthNo) return { label: `${month![0].toUpperCase()}${month!.slice(1, 3)}`, from: monthNo, to: monthNo + 1 };
    return null;
  }
  if (axis.type === "year") return Number.isFinite(y) ? { label: String(y), from: y, to: y + 1 } : null;

  const iso = text.match(/^(\d{4})~(\d{2})~(\d{2})$/);
  if (iso) return range(`${iso[1]}-${iso[2]}-${iso[3]}`, "day");
  const guess = (from: (year: number) => string, grain: Grain): Span => {
    if (Number.isFinite(y)) return range(from(y), grain);
    // Without a year: the latest one that has data.
    const used = from(latest) > String(axis.last) ? latest - 1 : latest;
    const span = range(from(used), grain);
    if (years.length > 1) notes.push(`No year was given, so I used ${span.label}, the latest one in the file.`);
    return span;
  };
  if (monthNo) {
    const day = text.match(/(?:^|[a-z] )(\d{1,2})(?:st|nd|rd|th)?(?= |$)/)?.[1];
    if (day && Number(day) <= 31) return guess((year) => `${year}-${two(monthNo)}-${two(Number(day))}`, "day");
    return guess((year) => `${year}-${two(monthNo)}-01`, "month");
  }
  const part = text.match(/^(?:q([1-4])|h([12])|(\w+) (quarter|half))/);
  if (part) {
    const half = part[2] || part[4] === "half";
    const n = Number(part[1] ?? part[2] ?? (part[3] === "last" && half ? 2 : ORDINAL[part[3]]));
    if (!half) return guess((year) => `${year}-${two((n - 1) * 3 + 1)}-01`, "quarter");
    const year = Number.isFinite(y) ? y : latest;
    return { label: `H${n} ${year}`, from: `${year}-${n === 1 ? "01" : "07"}-01`, to: n === 1 ? `${year}-07-01` : `${year + 1}-01-01` };
  }
  if (!Number.isFinite(y)) return null;
  // An Indian financial year runs from April to March.
  if (/^(fy|\d{4}-\d{2})/.test(text)) {
    const start = /-\d/.test(text) ? y : y - 1;
    return { label: `FY ${start}-${two((start + 1) % 100)}`, from: `${start}-04-01`, to: `${start + 1}-04-01` };
  }
  return range(`${y}-01-01`, "year");
}

const range = (from: string, grain: Grain): Span => ({ label: nameOf(from, grain), from, to: shift(from, grain, 1) });

export function readSpans(r: Text, set: Dataset): { spans: Span[]; notes: string[] } {
  const axis = set.time;
  const notes: string[] = [];
  const spans: Span[] = [];
  if (!axis) return { spans, notes };
  const years = axis.type === "date"
    ? [...new Set(set.rows.map((row) => row[axis.key]).filter((v): v is string => typeof v === "string").map((v) => Number(v.slice(0, 4))))].sort()
    : [...new Set(set.rows.map((row) => row[axis.key]).filter((v): v is number => typeof v === "number"))].sort((a, b) => a - b);
  const read = (text: string) => point(text.trim(), axis, years, notes);
  const end = axis.type === "date" ? shift(String(axis.last), "day", 1) : Number(axis.last) + 1;

  const between = r.take(new RegExp(`(?:between |from )?(${POINT})(?: ?- ?| to | and | through | until | till )(${POINT})(?![a-z0-9])`));
  if (between) {
    const [a, b] = [read(between[1]), read(between[2])];
    if (a && b) {
      const pair = / and /.test(between[0]) && !/^between/.test(between[0].trim());
      // "Compare 2023 and 2024" is two periods, "2022 to 2024" is one.
      if (pair || (/\b(compar|vs|versus|difference|chang|growth|grew|grow|increas|decreas|fell|drop|rose|why)/.test(r.text) && !/\btrend\b/.test(r.text))) spans.push(a, b);
      else {
        const from = a.from < b.from ? a : b;
        const to = a.from < b.from ? b : a;
        spans.push({ label: `${from.label} to ${to.label}`, from: from.from, to: to.to });
      }
      return { spans, notes: notes.slice(0, 1) };
    }
  }

  const versus = r.take(new RegExp(`(${POINT}) (?:vs|versus|against|compared? (?:to|with)|over|than) (${POINT})(?![a-z0-9])`));
  if (versus) {
    const [a, b] = [read(versus[1]), read(versus[2])];
    if (a && b) return { spans: a.from < b.from ? [a, b] : [b, a], notes };
  }

  const open = r.take(new RegExp(`\\b(since|after|before|until|till|from|starting) (?:from )?(${POINT})(?![a-z0-9])`));
  if (open) {
    const p = read(open[2]);
    if (p) {
      const word = open[1];
      if (word === "since" || word === "from" || word === "starting") spans.push({ label: `since ${p.label}`, from: p.from, to: end });
      else if (word === "after") spans.push({ label: `after ${p.label}`, from: p.to, to: end });
      else spans.push({ label: `${word} ${p.label}`, from: axis.first, to: word === "before" ? p.from : p.to });
      return { spans, notes };
    }
  }

  const back = r.take(/\b(?:in |over |during |for )?(?:the )?(?:last|past|previous|recent|latest|trailing) (\d+) (day|week|month|quarter|year)\b/);
  if (back) {
    const [, count, unit] = back;
    if (axis.type === "date") {
      const from = shift(startOf(String(axis.last), unit as Grain), unit as Grain, 1 - Number(count));
      spans.push({ label: `the last ${count} ${unit}s`, from: unit === "day" ? shift(String(axis.last), "day", 1 - Number(count)) : from, to: end });
      if (axis.partial && unit === "month") notes.push(`${nameOf(startOf(String(axis.last), "month"), "month")} is not complete: the data stops on ${periodName(axis.last, "day")}.`);
    } else spans.push({ label: `the last ${count} ${axis.grain}s`, from: Math.max(Number(axis.first), Number(axis.last) + 1 - Number(count)), to: end });
    return { spans, notes };
  }

  const relative = [...r.text.matchAll(/\b(this|current|last|latest|previous|most recent) (day|week|month|quarter|year)\b/g)];
  if (relative.length) {
    const both = relative.length > 1;
    for (const m of relative) {
      r.take(new RegExp(`\\b${m[1]} ${m[2]}\\b`));
      const grain = m[2] as Grain;
      const back = both && /last|previous/.test(m[1]) ? 1 : 0;
      if (axis.type === "date") spans.push(range(shift(startOf(String(axis.last), grain), grain, -back), grain));
      else spans.push({ label: axis.type === "year" ? String(Number(axis.last) - back) : `the latest ${axis.grain}`, from: Number(axis.last) - back, to: Number(axis.last) - back + 1 });
    }
    notes.push(`The latest ${relative[0][2]} in the file is ${spans[0].label.replace(/^the latest /, "")}.`);
    return { spans: spans.sort((a, b) => (a.from < b.from ? -1 : 1)), notes };
  }
  if (axis.type === "date") {
    const day = r.take(/\b(today|yesterday)\b/);
    if (day) {
      const span = range(day[1] === "today" ? String(axis.last) : shift(String(axis.last), "day", -1), "day");
      return { spans: [span], notes: [`The file ends on ${periodName(axis.last, "day")}, so ${day[1]} means ${span.label}.`] };
    }
  }

  const single = new RegExp(`(?<![a-z0-9])(${POINT})(?![a-z0-9])`);
  for (let m = single.exec(r.text), guard = 0; m && guard < 6; m = single.exec(r.text), guard++) {
    // "may" is a month only after a word such as "in", or next to a year.
    if (m[1] === "may" && !/\b(in|of|for|from|since|to|and|vs|during|is)\s*$/.test(r.text.slice(0, m.index))) break;
    const p = read(m[1]);
    r.take(single);
    if (p && !spans.some((s) => s.from === p.from && s.to === p.to)) spans.push(p);
  }
  return { spans: spans.sort((a, b) => (a.from < b.from ? -1 : 1)), notes: [...new Set(notes)].slice(0, 1) };
}
