import { expect, test } from "bun:test";
import type { Answer, PanelMember } from "../src/core/types";
import type { CallResult, ModelProvider } from "../src/panel";
import { QS1, QS2, addedQuestions, questionSet } from "../src/questions";
import { trialQuestions } from "../src/rounds/trial";
import type { QuestionTrialReport } from "../src/rounds/trial";

const members: PanelMember[] = ["claude", "grok"].map(id => ({ id, label: id, model: `${id}-model`, route: "cli" }));
const runtime = { now: () => Date.parse("2026-12-07T19:00:00Z"), sleep: async () => {}, pollCount: 1 };

function answer(text: string): Answer {
  return { text, model: "m", reportedModel: null, provider: "p", usage: { inputTokens: 1, outputTokens: 2, searches: 0 },
    citations: ["https://example.invalid/a"], searchUsed: true, finishReason: null, flags: [] };
}

test("a trial of qs-2 asks only the four questions it adds; qs-1 adds every question", () => {
  expect(questionSet("qs-2")).toBe(QS2);
  expect(questionSet("qs-9")).toBeUndefined();
  expect(addedQuestions(QS2).map(({ id }) => id)).toEqual(["open-commodities", "open-indices", "open-small", "open-undervalued"]);
  expect(addedQuestions(QS1)).toEqual([...QS1.open]);
});

test("the trial records every answer per member and repeat, retries a retryable call and stops a member out of plan", async () => {
  const asked: string[] = [];
  const tries = new Map<string, number>();
  const models: ModelProvider = {
    async ask(member, question): Promise<CallResult> {
      asked.push(`${member.id}:${question}`);
      if (member.id === "grok") return { kind: "unavailable", code: "plan-limit", dispatched: false };
      const seen = tries.get(question) ?? 0;
      tries.set(question, seen + 1);
      if (seen === 0) return { kind: "retryable", code: "transient", dispatched: true };
      return { kind: "answer", answer: answer(`reply to ${question}`), dispatched: true };
    },
  };
  const writes: QuestionTrialReport[] = [];
  const report = await trialQuestions(models, members, QS2, 2, runtime, report => writes.push(structuredClone(report)));

  expect(report.set).toBe("qs-2");
  expect(report.questions.map(({ id }) => id)).toEqual(addedQuestions(QS2).map(({ id }) => id));
  expect(asked.every(call => !QS1.open.some(question => call.endsWith(question.text)))).toBe(true);
  const answered = report.calls.filter(call => call.answer);
  expect(answered).toHaveLength(8);
  expect(new Set(answered.map(call => `${call.question}/${call.sample}`)).size).toBe(8);
  expect(answered.every(call => call.member === "claude" && call.answer!.text.startsWith("reply to "))).toBe(true);
  expect(report.calls.filter(call => call.outcome === "retryable:transient")).toHaveLength(4);
  expect(report.calls.filter(call => call.member === "grok")).toEqual([
    expect.objectContaining({ outcome: "unavailable:plan-limit", answer: null }),
  ]);
  expect(writes.at(-1)!.endedAt).toBe("2026-12-07T19:00:00.000Z");
  expect(writes.slice(0, -1).every(write => write.endedAt === null)).toBe(true);
});
