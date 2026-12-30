import { describe, expect, it } from "vitest";

import { answer } from "../app/engine";
import type { UploadedData } from "../app/types/data";
import { CASES } from "./questions";
import type { Case } from "./questions";

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.06, Math.abs(b) * 0.0006);

async function check(test: Case): Promise<string | null> {
  // A fresh copy, so an earlier question never helps by accident.
  const data: UploadedData = { ...test.data };
  if (test.after) await answer(test.after, data);
  const result = await answer(test.ask, data);
  const value = test.value === undefined || (result.value !== undefined && close(result.value, test.value));
  const said = (test.says ?? []).every((word) => result.message.includes(word));
  return value && said ? null : `${test.topic} | ${test.ask}\n     wanted ${test.value ?? ""} ${test.says?.join(", ") ?? ""}\n     got    ${result.value ?? ""} ${result.message}`;
}

describe("questions with known answers", () => {
  it("answers at least 95% correctly", async () => {
    const topics = new Map<string, [number, number]>();
    const wrong: string[] = [];
    for (const test of CASES) {
      const problem = await check(test);
      const [right, all] = topics.get(test.topic) ?? [0, 0];
      topics.set(test.topic, [right + (problem ? 0 : 1), all + 1]);
      if (problem) wrong.push(problem);
    }
    const right = CASES.length - wrong.length;
    console.log(`${[...topics].map(([t, [a, b]]) => `${t.padEnd(24)} ${a}/${b}`).join("\n")}\n${"All".padEnd(24)} ${right}/${CASES.length} (${((100 * right) / CASES.length).toFixed(1)}%)\n${wrong.join("\n")}`);
    expect(right / CASES.length).toBeGreaterThanOrEqual(0.95);
  }, 60_000);
});
