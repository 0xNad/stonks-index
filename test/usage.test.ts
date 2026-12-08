import { expect, test } from "bun:test";
import type { PanelMember } from "../src/core/types";
import { PINS } from "../src/panel/catalog";
import { activeMembers } from "../src/panel/runner";
import type { PanelConfig } from "../src/panel/runner";
import type { ModelProvider } from "../src/panel";
import { roundZero } from "../src/rounds/probe";
import { codexReserve, overDailyCeiling, planCapacity, remeasurementDue, selectRepeats, usageDelta } from "../src/rounds/usage";
import type { MeterReading, PanelPlan, Trial } from "../src/rounds/usage";

const date = "2026-12-02T18:00:00Z";
const reset = "2026-12-09T15:53:00Z";
const trial = (slots: number, weeklyPct: number | null) => ({
  slots, weeklyPct, finished: slots, wallMs: 2000, stop: null,
  meter: weeklyPct === null ? "unmetered" as const : "measured" as const,
});
const meter = (weeklyUsedPct: number): MeterReading => ({ weeklyUsedPct, resetAt: reset, sharedUse: false });

test("weekly ceilings are inclusive, trigger one uniform change and record the AC1 deviation", () => {
  const members = { claude: { daily: trial(39, 2), framing: trial(51, 3) }, gpt: { daily: trial(39, 1.99), framing: trial(51, 3) },
    grok: { daily: trial(39, null), framing: trial(51, null) } };
  expect(selectRepeats(members, date)).toEqual({ repeats: 3, event: undefined, coverage: {
    claude: { status: "measured", daily: 2, framing: 3 }, gpt: { status: "measured", daily: 1.99, framing: 3 },
    grok: { status: "unmetered", daily: null, framing: null },
  } });
  const result = selectRepeats({ ...members, gpt: { ...members.gpt, framing: trial(51, 3.01) } }, date);
  expect(result).toMatchObject({ repeats: 2, event: { date, code: "ac1-two-repeats", members: ["gpt"], repeats: 2 } });
  const plan: PanelPlan = { version: 1, mode: "panel", selectedAt: date, members: [PINS.claude, PINS.gpt, PINS.grok], ...result };
  expect(overDailyCeiling(plan, "gpt", 1)).toBe(false);
  plan.coverage!.gpt!.framing = 4.51;
  expect(overDailyCeiling(plan, "gpt", 1)).toBe(true);
  expect(overDailyCeiling(plan, "gpt", 2)).toBe(false);
  expect(overDailyCeiling(plan, "grok", 1)).toBe(false);
});

test("meter observations must share one clean window and accepted gaps require an actual plan limit", () => {
  const start = Date.parse(date);
  const end = start + 5_000;
  expect(usageDelta(meter(31.3), meter(33.3), start, end)).toEqual({ meter: "measured", weeklyPct: 2 });
  expect(usageDelta(null, null, start, end)).toEqual({ meter: "unmetered", weeklyPct: null });
  for (const [before, after] of [
    [meter(31), null],
    [meter(31), { ...meter(31), sharedUse: true }],
    [meter(31), { ...meter(32), resetAt: "2026-12-10T00:00:00Z" }],
    [meter(31), meter(30)],
    [{ ...meter(31), shorterResetAt: date }, { ...meter(32), shorterResetAt: date }],
  ] as const) {
    expect(usageDelta(before, after, start, end)).toEqual({ meter: "invalid", weeklyPct: null });
  }
  const stopped: Pick<Trial, "meter" | "weeklyPct" | "wallMs" | "slots" | "finished" | "stop"> = {
    ...trial(39, null), finished: 5, stop: "plan-limit",
  };
  const clauses = { claude: { daily: stopped, framing: trial(51, null) } };
  expect(() => selectRepeats(clauses, date)).toThrow("same-period");
  expect(selectRepeats(clauses, date, ["claude"])).toMatchObject({ repeats: 3, coverage: { claude: { status: "unavailable" } } });
  expect(() => selectRepeats({ claude: { ...clauses.claude, daily: { ...stopped, stop: "signed-out" } } }, date, ["claude"]))
    .toThrow("same-period");
});

test("repeat selection reports every failing slate, including older observations without outcome counts", () => {
  const members = {
    claude: { daily: { ...trial(39, null), finished: 38 }, framing: trial(51, null) },
    grok: { daily: { ...trial(39, null), finished: 38, outcomes: { answer: 38, "error:model-mismatch": 1 } },
      framing: { ...trial(51, null), finished: 50, outcomes: { answer: 50, "error:forbidden-tool": 1 } } },
  };
  expect(() => selectRepeats(members, date)).toThrow("Round zero needs complete, same-period load observations "
    + "(claude daily: 38 of 39 finished) (grok daily: 38 of 39 finished; error:model-mismatch 1) "
    + "(grok framing: 50 of 51 finished; error:forbidden-tool 1)");
});

test("Codex reserves remaining daily and framing costs, including the round before its Wednesday reset", () => {
  const plan: PanelPlan = { mode: "panel", version: 1, selectedAt: date, repeats: 3, members: [PINS.gpt],
    coverage: { gpt: { status: "measured", daily: 2, framing: 3 } } };
  const now = Date.parse("2026-12-08T14:00:00Z");
  const actual = planCapacity(plan, now, 7, "2026-12-15T23:59:59Z", { gpt: meter(91) }, now + 3_600_000);
  expect(actual.codex).toEqual({ rounds: 2, reservePct: 7.5, remainingPct: 9, fleetHeadroomPct: 1.5 });
  expect(codexReserve([2, 2, 2])).toBe(9);
  expect(codexReserve([0.2])).toBe(1);
  expect(codexReserve([null])).toBe(3);
  const late = Date.parse("2026-12-09T15:00:00Z");
  expect(planCapacity(plan, late, 1, "2026-12-15T23:59:59Z", { gpt: meter(91) }, late + 3_600_000).resetWarnings)
    .toEqual([{ member: "gpt", at: reset }]);
});

test("unmetered tools are due after seven committed rounds or their first limit hit", () => {
  const plan: PanelPlan = { mode: "panel", version: 1, selectedAt: date, measuredAfterSequence: 4, repeats: 3,
    members: [PINS.gpt, PINS.grok], coverage: {
      gpt: { status: "measured", daily: 2, framing: 3 }, grok: { status: "unmetered", daily: null, framing: null },
    } };
  expect(remeasurementDue(plan, 10, [])).toEqual([]);
  expect(remeasurementDue(plan, 10, ["gpt"])).toEqual([]);
  expect(remeasurementDue(plan, 5, ["grok", "grok"])).toEqual(["grok"]);
  expect(remeasurementDue(plan, 11, [])).toEqual(["grok"]);
  const admitted: PanelPlan = { ...plan, admissions: [{ id: "grok", at: date, measuredAfterSequence: 6 }] };
  expect(remeasurementDue(admitted, 12, [])).toEqual([]);
  expect(remeasurementDue(admitted, 12, ["grok"])).toEqual(["grok"]);
  expect(remeasurementDue(admitted, 13, [])).toEqual(["grok"]);
});

test("Gemini joins only from its dated admission and a dated exclusion removes one tool", () => {
  const config: PanelConfig = { version: 1, reserveThrough: "2026-12-15T23:59:59Z", tools: {},
    geminiAdmission: "2026-12-09T00:00:00Z", exclusions: { claude: { at: "2026-12-08T00:00:00Z", reason: "isolation" } },
  };
  const ids = (at: string) => activeMembers(config, Date.parse(at)).map(member => member.id);
  expect(ids(date)).toEqual(["claude", "gpt", "grok"]);
  expect(ids("2026-12-08T23:59:59Z")).toEqual(["gpt", "grok"]);
  expect(ids("2026-12-09T00:00:00Z")).toEqual(["gpt", "grok", "gemini"]);
});

test("round zero measures both uninterrupted three-repeat slates with serial per-tool calls and no saved answers", async () => {
  const crew = [PINS.claude, PINS.gpt, PINS.grok];
  const running = new Set<string>();
  const phases: unknown[] = [];
  const calls: string[] = [];
  let peak = 0;
  let time = Date.parse(date);
  const models: ModelProvider = { async ask(member: PanelMember) {
    expect(running.has(member.id)).toBe(false);
    running.add(member.id);
    peak = Math.max(peak, running.size);
    calls.push(member.id);
    await Promise.resolve();
    time += 20;
    running.delete(member.id);
    if (calls.length <= crew.length) return { kind: "retryable", code: "transient", dispatched: true };
    return { kind: "answer", dispatched: true, answer: {
      model: member.model, reportedModel: member.model, provider: member.route, text: "SYNTHETIC SCOPED ANSWER",
      citations: ["https://example.invalid/synthetic"], flags: [], finishReason: "stop",
      searchUsed: true, usage: { inputTokens: 10, outputTokens: 4, searches: 1 },
    } };
  } };
  const basket = ["bitcoin", "ethereum", "solana", "test-one", "test-two", "test-three"].map(id => ({ id, name: id, symbol: id }));
  const meters = new Map<string, number>();
  const result = await roundZero(models, crew, basket, async (member, slate) => {
    if (member.id === "grok") return null;
    const key = member.id + slate;
    const count = meters.get(key) ?? 0;
    meters.set(key, count + 1);
    const delta = slate === "framing" ? 3.1 : 2;
    return meter(count ? 71 + delta : 71);
  }, { now: () => time, sleep: async () => {}, pollCount: 1 }, 7, [], report => phases.push(report));
  expect(peak).toBe(3);
  expect(result.plan).toMatchObject({ repeats: 2, measuredAfterSequence: 7, event: { code: "ac1-two-repeats", members: ["claude", "gpt"] } });
  for (const member of crew) {
    expect(result.report.daily.byTool[member.id]).toMatchObject({ slots: 39, finished: 39, retries: 1, attempted: 40,
      outcomes: { answer: 39, "retryable:transient": 1 },
    });
    expect(result.report.framing.byTool[member.id]).toMatchObject({ slots: 51, finished: 51, retries: 0, attempted: 51,
      outcomes: { answer: 51 },
    });
  }
  expect(result.report.framing.byTool.grok).toMatchObject({ meter: "unmetered", weeklyPct: null, searches: 51 });
  expect(phases).toHaveLength(3);
  expect(JSON.stringify({ phases, result })).not.toContain("SYNTHETIC SCOPED ANSWER");
  expect(JSON.stringify({ phases, result })).not.toContain("https://example.invalid");
});

test("a full framing trial can establish a window beyond the daily hour", async () => {
  let time = Date.parse(date);
  const basket = ["bitcoin", "ethereum", "solana", "test-one", "test-two", "test-three"].map(id => ({ id, name: id, symbol: id }));
  const result = await roundZero({ async ask(member) {
    time += 70_000;
    return { kind: "answer", dispatched: true, answer: {
      model: member.model, reportedModel: member.model, provider: member.route, text: "SYNTHETIC",
      citations: [], flags: [], finishReason: "stop", searchUsed: null,
      usage: { inputTokens: null, outputTokens: null, searches: null },
    } };
  } }, [PINS.gpt], basket, async () => null, { now: () => time, sleep: async () => {}, pollCount: 1 }, 0, [], () => {});
  expect(result.report.framing.byTool.gpt).toMatchObject({ finished: 51, wallMs: 51 * 70_000, stop: null });
  expect(result.plan).toMatchObject({ framingWindowMs: 62 * 60_000 });
});
