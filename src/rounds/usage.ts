import { RunError } from "../core/errors";
import type { PanelMember, Repeats, Usage } from "../core/types";
import type { MemberGapReason } from "../panel";
import { framingRound } from "../questions";
import { DAY, MINUTE, stamp, utcDate } from "../storage";

export const PLAN_USAGE = {
  ceiling: { daily: 2, framing: 3 },
  codex: { factor: 1.5, minimum: 1, beforeMeasurement: 3 },
  remeasureAfter: 7,
} as const;

export const PANEL_WINDOW = 60 * MINUTE;
export const MAX_FRAMING_WINDOW = 4 * PANEL_WINDOW;

export type Slate = keyof typeof PLAN_USAGE.ceiling;
export interface MeterReading {
  weeklyUsedPct: number;
  resetAt: string;
  shorterResetAt?: string;
  sharedUse: boolean;
}

export interface Trial {
  startedAt: string;
  endedAt: string;
  wallMs: number;
  slots: number;
  attempted: number;
  finished: number;
  retries: number;
  searches: number;
  usage: Usage;
  stop: MemberGapReason | "window" | null;
  before: MeterReading | null;
  after: MeterReading | null;
  weeklyPct: number | null;
  meter: "measured" | "unmetered" | "invalid";
  outcomes?: Record<string, number>;
  calls?: { outcome: string; ms: number }[];
}

type Measurement = Pick<Trial, "meter" | "weeklyPct" | "wallMs" | "slots" | "finished" | "stop" | "outcomes">;

export type PlanCoverage = Record<string, {
  status: "measured" | "unmetered" | "unavailable";
  daily: number | null;
  framing: number | null;
}>;

export interface PlanEvent {
  date: string;
  code: "ac1-two-repeats";
  members: string[];
  repeats: 2;
}

export interface PanelPlan {
  version: 1;
  mode: "panel";
  selectedAt: string;
  members: PanelMember[];
  repeats: Repeats;
  framingWindowMs?: number;
  coverage?: PlanCoverage;
  event?: PlanEvent;
  measuredAfterSequence?: number;
  claudeGapUntil?: string;
  admissions?: { id: string; at: string; measuredAfterSequence: number }[];
}

export function usageDelta(before: MeterReading | null, after: MeterReading | null, started: number, ended: number):
  Pick<Trial, "meter" | "weeklyPct"> {
  if (!before && !after) return { meter: "unmetered", weeklyPct: null };
  if (!before || !after || before.resetAt !== after.resetAt || before.sharedUse || after.sharedUse
    || before.shorterResetAt !== after.shorterResetAt
    || !Number.isFinite(Date.parse(before.resetAt)) || ended >= Date.parse(before.resetAt)
    || (before.shorterResetAt && (!Number.isFinite(Date.parse(before.shorterResetAt)) || ended >= Date.parse(before.shorterResetAt)))
    || started > ended || after.weeklyUsedPct < before.weeklyUsedPct) {
    return { meter: "invalid", weeklyPct: null };
  }
  return { meter: "measured", weeklyPct: Number((after.weeklyUsedPct - before.weeklyUsedPct).toFixed(6)) };
}

export function selectRepeats(results: Record<string, Record<Slate, Measurement>>, selectedAt: string,
  acceptedUnavailable: readonly string[] = []) {
  const coverage: PlanCoverage = {};
  const over: string[] = [];
  const failures: string[] = [];
  for (const [member, { daily, framing }] of Object.entries(results)) {
    if (acceptedUnavailable.includes(member) && [daily, framing].some(trial => trial.stop === "plan-limit")) {
      coverage[member] = { status: "unavailable", daily: null, framing: null };
      continue;
    }
    const trials = [daily, framing];
    for (const [slate, trial] of [["daily", daily], ["framing", framing]] as const) {
      const failure = incompleteObservation(member, slate, trial);
      if (failure) failures.push(failure);
    }
    coverage[member] = { status: trials.every(trial => trial.meter === "measured") ? "measured" : "unmetered",
      daily: daily.weeklyPct, framing: framing.weeklyPct };
    if ((daily.weeklyPct ?? 0) > PLAN_USAGE.ceiling.daily || (framing.weeklyPct ?? 0) > PLAN_USAGE.ceiling.framing) over.push(member);
  }
  if (failures.length) throw incompleteLoadError(failures);
  const repeats: Repeats = over.length ? 2 : 3;
  const event: PlanEvent | undefined = over.length
    ? { date: selectedAt, code: "ac1-two-repeats", members: over.sort(), repeats: 2 }
    : undefined;
  return { repeats, coverage, event };
}

export function incompleteObservation(member: string, slate: Slate, trial: Measurement): string | null {
  const expectedSlots = slate === "daily" ? 39 : 51;
  if (trial.slots === expectedSlots && trial.finished === trial.slots && !trial.stop && trial.meter !== "invalid") return null;

  const details = [`${trial.finished} of ${trial.slots} finished`];
  const outcomes = Object.entries(trial.outcomes ?? {}).filter(([outcome]) => outcome !== "answer");
  if (outcomes.length) details.push(outcomes.map(([outcome, count]) => `${outcome} ${count}`).join(", "));
  if (trial.stop && !trial.outcomes?.[`unavailable:${trial.stop}`]) details.push(`stopped: ${trial.stop}`);
  if (trial.meter === "invalid") details.push("invalid meter observation");
  if (trial.slots !== expectedSlots) details.push(`expected ${expectedSlots} slots`);
  return `(${member} ${slate}: ${details.join("; ")})`;
}

export function incompleteLoadError(failures: readonly string[]): RunError {
  return new RunError(`Round zero needs complete, same-period load observations ${failures.join(" ")}`);
}

const slateFor = (sequence: number): Slate => framingRound(sequence) ? "framing" : "daily";

export function collectionWindow(plan: PanelPlan | undefined, sequence: number): number {
  const measured = plan?.framingWindowMs;
  if (measured !== undefined && (!Number.isSafeInteger(measured) || measured < PANEL_WINDOW || measured > MAX_FRAMING_WINDOW)) {
    throw new RunError("Invalid measured framing window");
  }
  return framingRound(sequence) ? measured ?? PANEL_WINDOW : PANEL_WINDOW;
}

export function plannedCost(plan: PanelPlan, member: string, sequence: number): number | null {
  return projectedCost(plan.coverage?.[member]?.[slateFor(sequence)] ?? null, plan.repeats);
}

function projectedCost(measured: number | null, repeats: Repeats): number | null {
  return measured === null ? null : measured * repeats / 3;
}

export function overTrialCeiling(measured: number | null, repeats: Repeats, slate: Slate): boolean {
  const estimated = projectedCost(measured, repeats);
  return estimated !== null && estimated > PLAN_USAGE.ceiling[slate];
}

export function overSlateCeiling(plan: PanelPlan, member: string, slate: Slate): boolean {
  return overTrialCeiling(plan.coverage?.[member]?.[slate] ?? null, plan.repeats, slate);
}

export function overDailyCeiling(plan: PanelPlan, member: string, sequence: number): boolean {
  return overSlateCeiling(plan, member, slateFor(sequence));
}

export function attemptAllowance(plan: PanelPlan, member: string, sequence: number): number {
  const slate = slateFor(sequence);
  const measured = plan.coverage?.[member]?.[slate];
  if (!measured) return Infinity;
  const trialSlots = slate === "framing" ? 51 : 39;
  const attempts = PLAN_USAGE.ceiling[slate] * trialSlots / measured;
  return Math.floor(attempts + Number.EPSILON * attempts);
}

export function codexReserve(roundCosts: readonly (number | null)[]): number {
  const total = roundCosts.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const minimum = roundCosts.some(value => value === null) ? PLAN_USAGE.codex.beforeMeasurement : PLAN_USAGE.codex.minimum;
  return Math.max(minimum, total * PLAN_USAGE.codex.factor);
}

export function planCapacity(plan: PanelPlan, now: number, sequence: number, reserveThrough: string,
  meters: Record<string, MeterReading>, closesAt: number, windowStartsAt = now) {
  const reset = Date.parse(meters.gpt?.resetAt ?? "");
  const through = Date.parse(reserveThrough);
  const costs: (number | null)[] = [];
  if (Number.isFinite(reset) && now < reset && now <= through) {
    costs.push(plannedCost(plan, "gpt", sequence++));
    for (let date = Date.parse(utcDate(now) + "T14:00:00Z") + DAY; date < reset && date <= through; date += DAY) {
      // A scheduled round is conservatively counted if it starts before reset.
      costs.push(plannedCost(plan, "gpt", sequence++));
    }
  }
  if (!Number.isFinite(reset) && plan.members.some(member => member.id === "gpt")) costs.push(null);
  const resetWarnings = Object.entries(meters).flatMap(([member, meter]) =>
    [meter.resetAt, meter.shorterResetAt].filter((at): at is string => !!at
      && Date.parse(at) > windowStartsAt && Date.parse(at) < closesAt).map(at => ({ member, at })));
  const reservePct = codexReserve(costs);
  const remainingPct = meters.gpt ? 100 - meters.gpt.weeklyUsedPct : null;
  return { at: stamp(now), codex: { rounds: costs.length, reservePct, remainingPct,
    fleetHeadroomPct: remainingPct === null ? null : Math.max(0, remainingPct - reservePct) },
    resetWarnings };
}

export function remeasurementDue(plan: PanelPlan, sequence: number, hits: readonly string[]): string[] {
  return plan.members.flatMap(member => {
    const coverage = plan.coverage?.[member.id];
    const measuredAfter = plan.admissions?.findLast(admission => admission.id === member.id)?.measuredAfterSequence
      ?? plan.measuredAfterSequence ?? 0;
    const elapsed = sequence - measuredAfter;
    return coverage && ((coverage.status === "unmetered" && (elapsed >= PLAN_USAGE.remeasureAfter || hits.includes(member.id)))
      || coverage.status === "unavailable") ? [member.id] : [];
  });
}
