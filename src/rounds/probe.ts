import { RunError } from "../core/errors";
import type { PanelMember, Usage } from "../core/types";
import { UNKNOWN_USAGE } from "../panel";
import type { ModelProvider } from "../panel";
import { questionSetFor, questionsFor, schedule } from "../questions";
import { MINUTE, SECOND, stamp, utcDate } from "../storage";
import { validFrozenBasket } from "./basket";
import type { Basket } from "./basket";
import type { Runtime } from "./collector";
import { PANEL_WINDOW, selectRepeats, usageDelta } from "./usage";
import type { MeterReading, PanelPlan, Slate, Trial } from "./usage";

export const CALL_TIMEOUT = 150 * SECOND;
export const CANDIDATE_TIME = 2 * MINUTE;

export type Meter = (member: PanelMember, slate: Slate | "launch") => Promise<MeterReading | null>;

function addUsage(total: Usage, call: Usage) {
  for (const key of ["inputTokens", "outputTokens", "searches"] as const) {
    const value = call[key];
    if (value !== null) total[key] = (total[key] ?? 0) + value;
  }
}

async function measure(models: ModelProvider, members: PanelMember[], basket: Basket, slate: Slate,
  meter: Meter, runtime: Runtime) {
  const started = runtime.now();
  const day = utcDate(started);
  const questions = questionsFor(questionSetFor(day), slate === "framing" ? 1 : 2, basket);
  const slots = schedule(day, questions, members, 3);
  const byId = new Map(questions.map(question => [question.id, question.text]));
  const results = await Promise.allSettled(members.map(async member => {
    const before = await meter(member, slate);
    const begin = runtime.now();
    const planned = slots.filter(slot => slot.member === member.id);
    const outcomes: Record<string, number> = {};
    const calls: NonNullable<Trial["calls"]> = [];
    const trial: Trial = {
      startedAt: stamp(begin), endedAt: stamp(begin), wallMs: 0, slots: planned.length, attempted: 0,
      finished: 0, retries: 0, searches: 0, usage: { ...UNKNOWN_USAGE }, stop: null, outcomes, calls,
      before, after: null, meter: "unmetered", weeklyPct: null,
    };
    // Bound the framing trial by its own slate and retry limit so it can establish a longer window.
    const window = slate === "daily" ? PANEL_WINDOW - CANDIDATE_TIME : planned.length * 3 * CALL_TIMEOUT;
    for (const slot of planned) {
      if (trial.stop) break;
      for (let attempt = 0; attempt < 3; attempt++) {
        const attemptStarted = runtime.now();
        const remaining = begin + window - attemptStarted;
        if (remaining <= 0) { trial.stop = "window"; break; }
        if (attempt > 0) trial.retries++;
        const result = await models.ask(member, byId.get(slot.question)!, AbortSignal.timeout(Math.min(CALL_TIMEOUT, remaining)));
        const ms = runtime.now() - attemptStarted;
        const outcome = result.kind === "answer" ? "answer" : `${result.kind}:${result.code}`;
        outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
        calls.push({ outcome, ms });
        if (result.dispatched) trial.attempted++;
        const usage = result.metadata?.usage ?? (result.kind === "answer" ? result.answer.usage : null);
        const searched = result.metadata?.searchUsed ?? (result.kind === "answer" ? result.answer.searchUsed : null);
        if (usage) addUsage(trial.usage, usage);
        if (searched === true) trial.searches++;
        if (result.kind === "unavailable") trial.stop = result.code;
        if (result.kind === "answer") trial.finished++;
        if (result.kind !== "retryable") break;
      }
    }
    const end = runtime.now();
    trial.endedAt = stamp(end);
    trial.wallMs = end - begin;
    trial.after = await meter(member, slate);
    Object.assign(trial, usageDelta(before, trial.after, started, runtime.now()));
    return [member.id, trial] as const;
  }));
  const byTool: Record<string, Trial> = {};
  for (const result of results) {
    if (result.status === "rejected") throw result.reason;
    byTool[result.value[0]] = result.value[1];
  }
  return { startedAt: stamp(started), endedAt: stamp(runtime.now()), wallMs: runtime.now() - started, byTool };
}

type SlateTrial = Awaited<ReturnType<typeof measure>>;
export interface TrialProgress {
  version: number;
  startedAt: string;
  status: "measuring-daily" | "measuring-framing" | "measured";
  daily?: SlateTrial;
  framing?: SlateTrial;
}

export async function measurePanel(models: ModelProvider, members: PanelMember[], basket: Basket, meter: Meter, runtime: Runtime,
  acceptUnavailable: readonly string[], persist: (report: TrialProgress) => void, checkDaily?: (daily: SlateTrial) => void) {
  if (!members.length || !validFrozenBasket(basket)) throw new RunError("Round zero needs an eligible panel and six-asset basket");
  const startedAt = stamp(runtime.now());
  persist({ version: 1, startedAt, status: "measuring-daily" });
  const daily = await measure(models, members, basket, "daily", meter, runtime);
  checkDaily?.(daily);
  persist({ version: 1, startedAt, status: "measuring-framing", daily });
  const framing = await measure(models, members, basket, "framing", meter, runtime);
  const trials = Object.fromEntries(members.map(member => [member.id, {
    daily: daily.byTool[member.id]!, framing: framing.byTool[member.id]!,
  }]));
  const report = { version: 1, startedAt, status: "measured", daily, framing } as const;
  persist(report);
  const selectedAt = stamp(runtime.now());
  const selection = selectRepeats(trials, selectedAt, acceptUnavailable);
  const framingPace = Math.max(0, ...Object.values(framing.byTool).filter(trial => !trial.stop).map(trial => trial.wallMs));
  const framingWindowMs = Math.max(PANEL_WINDOW, Math.ceil(framingPace / MINUTE) * MINUTE + CANDIDATE_TIME);
  return { report, selectedAt, framingWindowMs, selection };
}

export async function roundZero(models: ModelProvider, members: PanelMember[], basket: Basket, meter: Meter, runtime: Runtime,
  measuredAfterSequence: number, acceptUnavailable: readonly string[], persist: (report: unknown) => void) {
  const { report, selectedAt, framingWindowMs, selection } =
    await measurePanel(models, members, basket, meter, runtime, acceptUnavailable, persist);
  const plan: PanelPlan = { version: 1, mode: "panel", selectedAt, members, measuredAfterSequence, framingWindowMs, ...selection };
  return { report, plan };
}
