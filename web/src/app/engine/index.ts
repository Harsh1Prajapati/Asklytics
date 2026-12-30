/** Question in, answer out. Everything runs in the browser. */

import type { Answer, UploadedData } from "../types/data";
import { Analyst } from "./analyst";
import { checkSql, openSession } from "./database";
import { mainMetric, understand } from "./understand";
import type { Dataset, Plan } from "./types";

/** The last question about each file, so "and in the North?" makes sense. */
const memory = new WeakMap<UploadedData, { plan: Plan; set: Dataset }>();

export async function answer(question: string, data: UploadedData): Promise<Answer> {
  const session = await openSession(data);
  const usable = session.datasets.filter((d) => d.rows.length);
  if (!usable.length) return { message: "This file has no rows to work with." };
  const last = memory.get(data);
  // With several sheets, use the one that understands the question best.
  const best = usable
    .map((set) => {
      const plan = understand(question, set, last?.set === set ? last.plan : null);
      const score = plan.where.length * 2 + plan.groups.length * 2 + (plan.intent === "help" ? -5 : 0) - plan.unknown.length - (plan.notes.some((n) => n.startsWith("!")) ? 4 : 0) + (plan.metrics.some((m) => m.label !== mainMetric(set)?.label) ? 1 : 0) + (last?.set === set ? 0.5 : 0);
      return { set, plan, score };
    })
    .sort((a, b) => b.score - a.score)[0];
  const analyst = new Analyst(session, best.set, best.plan);
  analyst.asked = question.toLowerCase();
  const result = analyst.answer();
  if (!["help", "columns", "quality"].includes(best.plan.intent) && best.plan.metrics.length) memory.set(data, best);
  return result;
}

export async function starters(data: UploadedData): Promise<string[]> {
  const { datasets } = await openSession(data);
  const set = datasets.find((d) => mainMetric(d)) ?? datasets[0];
  const m = set && mainMetric(set);
  if (!m) return ["What is in this file?"];
  const name = m.label.toLowerCase();
  const group = set.columns.find((c) => c.role === "dimension" && c.distinct > 1 && c.distinct <= 40);
  return [
    "Give me an overview",
    ...(group ? [`Which ${group.label.toLowerCase()} has the highest ${name}?`] : []),
    ...(set.time ? [set.rows.length > 30 && set.time.type === "date" ? `Why did ${name} fall?` : `Show ${name} growth`, `Forecast ${name}`] : []),
    "What can I ask?",
  ].slice(0, 5);
}

export async function runSql(sql: string, data: UploadedData): Promise<Array<Record<string, unknown>>> {
  const problem = checkSql(sql);
  if (problem) throw new Error(problem);
  const session = await openSession(data);
  return session.run(sql).slice(0, 500);
}
