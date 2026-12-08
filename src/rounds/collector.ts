import { existsSync } from "node:fs";
import { join } from "node:path";
import { jsonBytes } from "../core/bytes";
import type { Answer, MarketUniverse, Proof, Question, Slot } from "../core/types";
import { scanAnswerPrivacy, scanAttemptModelPrivacy, scanFields } from "../guard";
import type { Guard, PrivacyReason } from "../guard";
import type { MarketData } from "../market";
import type { CallCode, CallMetadata, CallResult, MemberGapReason, ModelProvider } from "../panel";
import { allowsUnreportedModel } from "../panel/commands";
import type { Committer } from "../proof";
import { questionSetFor, questionsFor, schedule } from "../questions";
import { DAY, RunError, SECOND, jsonFiles, readJson, stamp, utcDate, withWriterLock, writeJson } from "../storage";
import type { Paths } from "../storage";
import { freezeBasket, readFrozenBasket } from "./basket";
import { JOURNAL_VERSION, advanceCommit, stageCommit, withholdUnprovenAnswers } from "./commit";
import type { CommitState } from "./commit";
import { readRoundLedger } from "./ledger";
import { CALL_TIMEOUT, CANDIDATE_TIME } from "./probe";
import { attemptAllowance, collectionWindow, overDailyCeiling, remeasurementDue } from "./usage";
import type { PanelPlan } from "./usage";

export type { PanelPlan } from "./usage";

type Terminal = "answer" | "error" | "uncertain" | "window-skipped" | "member-unavailable" | "held";
type GapStage = "collection-window" | "no-dispatch";
interface GapAudit { roundId: string; reason: "first-window-cannot-fit" }

interface Attempt {
  startedAt: string;
  endedAt?: string;
  status: "reserved" | "held" | CallResult["kind"];
  code?: CallCode;
  forbiddenTools?: string[];
  metadata?: CallMetadata;
  dispatched?: boolean;
}

interface SlotRecord extends Slot {
  attempts: Attempt[];
  terminal?: Terminal;
  answer?: Answer;
  gapReason?: MemberGapReason;
}

interface Journal extends CommitState {
  plan: PanelPlan;
  id: string;
  sequence: number;
  phase: "collecting" | "committing" | "committed" | "gap";
  gapStage?: GapStage;
  /** The first round opens whenever it is run on its UTC day; later rounds keep the daily slot. */
  scheduleException: "first-round-before-start" | "first-round-after-start" | null;
  gapsBefore: string[];
  claimedAt: string;
  closesAt: string;
  closedAt?: string;
  market?: MarketUniverse;
  candidates?: Awaited<ReturnType<MarketData["candidates"]>>;
  questions?: Question[];
  slots?: SlotRecord[];
}

export interface Runtime {
  now(): number;
  sleep(ms: number): Promise<void>;
  pollCount: number;
}

export const LIVE_RUNTIME: Runtime = { now: Date.now, sleep: Bun.sleep, pollCount: 9 };
interface Dependencies {
  models: ModelProvider | ((roundId: string, startedMembers: ReadonlySet<string>) => ModelProvider);
  market: MarketData;
  committer: Committer;
  runtime: Runtime;
  guard: Guard;
  recoverBindings?(): Promise<void>;
  onOpening?(plan: PanelPlan, sequence: number, claimedAt: number, closesAt: number): Promise<void>;
  /** An operator's manual run may open the first round before the daily slot; the journal records it. */
  openFirstRoundEarly?: boolean;
}

export type CollectionReceipt =
  | { roundId: string; status: "committed" | "already-committed"; proof: Proof }
  | { roundId: string; status: "pending" | "gap"; stage: string }
  | { roundId: string; status: "outside-window" };

function attempted(journal: Journal): boolean {
  return !!journal.slots?.some(slot => slot.attempts.some(attempt => attempt.dispatched === true));
}

function recoverDispatches(journal: Journal, now: number): boolean {
  let recovered = false;
  for (const slot of journal.slots ?? []) {
    const attempt = slot.attempts.at(-1);
    if (!attempt || attempt.status !== "reserved") continue;
    attempt.status = "uncertain";
    attempt.endedAt = stamp(now);
    attempt.code = "interrupted-dispatch";
    attempt.dispatched = false;
    slot.terminal = "uncertain";
    recovered = true;
  }
  return recovered;
}

function holdAnswer(paths: Paths, roundId: string, slot: SlotRecord, attempt: Attempt,
  reason: PrivacyReason, answer: Answer, observedCitations?: readonly string[]): void {
  const path = join(paths.state, "quarantine", roundId, slot.id + "-" + slot.attempts.length + ".json");
  if (!existsSync(path)) writeJson(path, { reason, answer, observedCitations }, true);
  delete slot.answer;
  attempt.status = "held";
  slot.terminal = "held";
}

function checkJournalPrivacy(paths: Paths, journal: Journal, guard: Guard, persist: () => void): boolean {
  let changed = false;
  const closed = journal.phase === "committing" || journal.closedAt !== undefined;
  for (const slot of journal.slots ?? []) {
    const answer = slot.answer;
    if (answer) {
      const reason = scanAnswerPrivacy(guard, answer);
      if (reason) {
        if (closed) return false;
        holdAnswer(paths, journal.id, slot, slot.attempts.at(-1)!, reason, answer);
        changed = true;
      }
    }
    for (const { metadata } of slot.attempts) {
      if (metadata && scanAttemptModelPrivacy(guard, metadata.reportedModel)) {
        if (closed) return false;
        metadata.reportedModel = null;
        changed = true;
      }
    }
  }
  if (changed) persist();
  return true;
}

function settleSlot(paths: Paths, roundId: string, guard: Guard, slot: SlotRecord, attempt: Attempt,
  result: CallResult, now: number): void {
  attempt.endedAt = stamp(now);
  attempt.status = result.kind;
  attempt.dispatched = result.dispatched;
  if (result.metadata) {
    const { reportedModel, usage, searchUsed } = result.metadata;
    attempt.metadata = { reportedModel: reportedModel && !scanAttemptModelPrivacy(guard, reportedModel) ? reportedModel : null,
      usage, searchUsed };
  }
  if (result.kind === "answer") {
    const { answer } = result;
    const reason = scanAnswerPrivacy(guard, answer, result.observedCitations);
    if (reason) {
      holdAnswer(paths, roundId, slot, attempt, reason, answer, result.observedCitations);
    } else {
      slot.answer = answer;
      slot.terminal = "answer";
    }
    return;
  }
  attempt.code ??= result.code;
  if (result.kind === "error" && result.code === "forbidden-tool" && result.forbiddenTools?.length) {
    attempt.forbiddenTools = result.forbiddenTools.filter(name => !scanFields(guard, [name]));
  }
  if (result.kind === "unavailable") return;
  if (result.kind === "retryable") {
    if (slot.attempts.length >= 3) slot.terminal = "error";
  } else {
    slot.terminal = result.kind;
  }
}

async function askPanelSlots(paths: Paths, journal: Journal, { models: source, runtime, guard }: Dependencies, persist: () => void): Promise<void> {
  if (recoverDispatches(journal, runtime.now())) persist();
  // A reserved call may already have run before an interruption.
  const models = typeof source === "function"
    ? source(journal.id, new Set(journal.slots!.filter(slot => slot.attempts.length).map(slot => slot.member)))
    : source;
  const questions = new Map(journal.questions!.map(question => [question.id, question.text]));
  const closeAt = Date.parse(journal.closesAt);
  const deadline = closeAt - CANDIDATE_TIME;
  const completed = await Promise.allSettled(journal.plan.members.map(async member => {
    const memberSlots = journal.slots!.filter(slot => slot.member === member.id);
    const pending = memberSlots.filter(slot => !slot.terminal);
    const missRemaining = (code: MemberGapReason) => {
      for (const missed of pending) {
        if (missed.terminal) continue;
        missed.terminal = "member-unavailable";
        missed.gapReason = code;
      }
      persist();
    };
    if (journal.plan.coverage?.[member.id]?.status === "unavailable") {
      const accepted = member.id === "claude" && Date.parse(journal.plan.claudeGapUntil ?? "") > runtime.now();
      missRemaining(accepted ? "plan-limit" : "tool-unverified");
      return;
    }
    if (overDailyCeiling(journal.plan, member.id, journal.sequence)) {
      missRemaining("plan-ceiling");
      return;
    }
    const previousGap = memberSlots.find(slot => slot.gapReason)?.gapReason;
    if (previousGap) {
      missRemaining(previousGap);
      return;
    }
    const allowance = attemptAllowance(journal.plan, member.id, journal.sequence);
    // An interrupted or inconclusive invocation may have been charged. Retain its reservation across restarts.
    let used = memberSlots.reduce((total, slot) => total + slot.attempts.length, 0);
    const remaining = deadline - runtime.now();
    if (pending.length && used < allowance && remaining > 0 && models.beforeRound) {
      const reason = await models.beforeRound(member, AbortSignal.timeout(remaining));
      if (reason) {
        missRemaining(reason);
        return;
      }
    }
    for (const slot of pending) {
      while (!slot.terminal) {
        if (used >= allowance) {
          missRemaining("plan-ceiling");
          return;
        }
        const now = runtime.now();
        if (now >= deadline) {
          slot.terminal = "window-skipped";
          persist();
          break;
        }
        const attempt: Attempt = { startedAt: stamp(now), status: "reserved" };
        slot.attempts.push(attempt);
        used++;
        persist();
        const signal = AbortSignal.timeout(Math.min(CALL_TIMEOUT, deadline - now));
        let result = await models.ask(member, questions.get(slot.question)!, signal);
        const finishedAt = runtime.now();
        if (result.kind === "answer") {
          const { answer } = result;
          const { reportedModel, usage, searchUsed } = answer;
          const metadata = result.metadata ?? { reportedModel, usage, searchUsed };
          const pinMatches = reportedModel === member.model || (reportedModel === null
            && answer.flags.includes("model-not-reported") && allowsUnreportedModel(member.id));
          if (!pinMatches || answer.model !== member.model || answer.provider !== member.route) {
            result = { kind: "error", code: "model-mismatch", dispatched: result.dispatched, metadata };
          } else if (finishedAt >= closeAt) {
            result = { kind: "error", code: "answer-outside-window", dispatched: result.dispatched, metadata };
          }
        }
        settleSlot(paths, journal.id, guard, slot, attempt, result, finishedAt);
        if (result.kind === "unavailable") {
          missRemaining(result.code);
          return;
        }
        if (result.kind === "error" && result.code === "forbidden-tool") {
          missRemaining("tool-unverified");
          const date = stamp(finishedAt);
          const file = `${date}-${journal.id}-${slot.id.replaceAll("/", "-")}-${slot.attempts.length}-forbidden-tool.json`;
          try {
            writeJson(join(paths.state, "method-events", file), { date, code: result.code, roundId: journal.id,
              slot: slot.id, attempt: slot.attempts.length, forbiddenTools: attempt.forbiddenTools ?? [] }, true);
          } catch { /* The journal already holds the attempt and member gap. */ }
          return;
        }
        persist();
      }
    }
  }));
  const failed = completed.find(result => result.status === "rejected");
  if (failed) throw failed.reason;
}

function lastObservation(journal: Journal): string {
  let latest = journal.market!.capturedTo;
  for (const slot of journal.slots!) {
    for (const attempt of slot.attempts) {
      if (attempt.dispatched !== true) continue;
      const { startedAt, endedAt } = attempt;
      if (startedAt > latest) latest = startedAt;
      if (endedAt && endedAt <= journal.closesAt && endedAt > latest) latest = endedAt;
    }
  }
  return latest;
}

function answersFile(journal: Journal) {
  return {
    schema: "stonks-index/answers/1", roundId: journal.id, sequence: journal.sequence, cluster: journal.cluster,
    questionSet: questionSetFor(journal.id).id, questions: journal.questions, panel: journal.plan.members,
    plan: { mode: journal.plan.mode, repeats: journal.plan.repeats, coverage: journal.plan.coverage, event: journal.plan.event },
    claimedAt: journal.claimedAt, collectedTo: journal.closedAt, windowClosesAt: journal.closesAt,
    scheduleException: journal.scheduleException, gapsBefore: journal.gapsBefore,
    // Keep diagnostics out of the byte format already committed to Solana.
    slots: journal.slots?.map(({ attempts, ...slot }) => ({
      ...slot, attempts: attempts.map(({ forbiddenTools: _forbiddenTools, ...attempt }) => attempt),
    })),
  };
}

class PrivacyHold extends Error {}

async function advance(paths: Paths, journal: Journal, deps: Dependencies): Promise<CollectionReceipt> {
  const { runtime, market, committer } = deps;
  const persist = () => writeJson(join(paths.journals, journal.id + ".json"), journal);
  if (journal.phase === "committed") return { roundId: journal.id, status: "already-committed", proof: journal.proof! };
  const pending = (stage: string): CollectionReceipt => ({ roundId: journal.id, status: "pending", stage });
  const gap = (stage: GapStage): CollectionReceipt => {
    journal.phase = "gap";
    journal.gapStage = stage;
    persist();
    return { roundId: journal.id, status: "gap", stage };
  };
  if (journal.phase === "gap") return { roundId: journal.id, status: "gap", stage: journal.gapStage ?? "collection-window" };

  const holdPrivacy = () => {
    recordLeadIssue(paths, journal.id, "needs-lead-privacy");
    withholdUnprovenAnswers(paths, journal.id);
    return pending("needs-lead-privacy");
  };
  const noDispatchGap = () => gap(journal.slots?.some(slot => slot.attempts.some(attempt => attempt.code !== "interrupted-dispatch"))
    ? "no-dispatch" : "collection-window");
  if (journal.phase === "committing" && !attempted(journal)) return pending("needs-lead-dispatch-evidence");

  if (journal.phase === "collecting") {
    if (journal.closedAt && !attempted(journal)) return noDispatchGap();
    const closeAt = Date.parse(journal.closesAt);
    if (!journal.slots) {
      if (runtime.now() >= closeAt - CANDIDATE_TIME - CALL_TIMEOUT) return gap("collection-window");
      const frozen = readFrozenBasket(paths.state);
      const timeout = Math.min(market.captureBudgetMs ?? 120 * SECOND, closeAt - CANDIDATE_TIME - CALL_TIMEOUT - runtime.now());
      const snapshot = await market.capture(frozen?.map(asset => asset.id) ?? [], AbortSignal.timeout(Math.max(1, timeout)));
      const capturedAt = runtime.now();
      if (capturedAt >= closeAt) return gap("collection-window");
      const basket = frozen ?? freezeBasket(paths.state, snapshot, capturedAt);
      if (!basket) return pending("basket-eligibility");
      journal.market = snapshot;
      journal.questions = questionsFor(questionSetFor(journal.id), journal.sequence, basket);
      journal.slots = schedule(journal.id, journal.questions, journal.plan.members, journal.plan.repeats)
        .map(slot => ({ ...slot, attempts: [] }));
      persist();
    }

    if (!journal.closedAt) {
      await askPanelSlots(paths, journal, deps, persist);
      const hits = journal.slots.filter(slot => slot.gapReason === "plan-limit").map(slot => slot.member);
      const due = remeasurementDue(journal.plan, journal.sequence - 1, hits);
      if (due.length) writeJson(join(paths.state, "remeasure", journal.id + ".json"),
        { roundId: journal.id, due, planSelectedAt: journal.plan.selectedAt });
      if (!attempted(journal)) return noDispatchGap();
      checkJournalPrivacy(paths, journal, deps.guard, persist);
      const texts = journal.slots.flatMap(slot => slot.answer ? [slot.answer.text] : []);
      const remaining = closeAt - runtime.now();
      const candidates = texts.length && remaining > 0
        ? await market.candidates(journal.market!, texts, AbortSignal.timeout(remaining))
        : undefined;
      const finishedAt = runtime.now();
      journal.candidates = candidates && finishedAt < closeAt ? candidates
        : { assets: [], unresolved: [], missing: texts.length ? ["candidate-window"] : [] };
      journal.closedAt = finishedAt < closeAt ? stamp(finishedAt) : lastObservation(journal);
      persist();
    }

    if (!checkJournalPrivacy(paths, journal, deps.guard, persist)) return holdPrivacy();
    journal.identity = await stageCommit(paths, journal.id, journal.sequence, answersFile(journal), {
      schema: "stonks-index/market/1", roundId: journal.id, sequence: journal.sequence,
      universe: journal.market, candidates: journal.candidates,
    });
    journal.phase = "committing";
    persist();
  }

  let proof: Proof | null;
  try {
    proof = await advanceCommit(paths, journal, committer, persist, {
      count: runtime.pollCount, delay: () => runtime.sleep(4 * SECOND),
    }, answers => {
      // The privacy decision must apply to the exact staged bytes.
      if (!checkJournalPrivacy(paths, journal, deps.guard, persist) || !answers.equals(jsonBytes(answersFile(journal)))) {
        throw new PrivacyHold();
      }
    });
  } catch (error) {
    if (error instanceof PrivacyHold) return holdPrivacy();
    throw error;
  }
  if (!proof) return pending("memo-finality");
  const due = remeasurementDue(journal.plan, journal.sequence,
    journal.slots?.filter(slot => slot.gapReason === "plan-limit").map(slot => slot.member) ?? []);
  if (due.length) writeJson(join(paths.state, "remeasure", journal.id + ".json"),
    { roundId: journal.id, due, planSelectedAt: journal.plan.selectedAt });
  journal.phase = "committed";
  persist();
  return { roundId: journal.id, status: "committed", proof };
}

function recordLeadIssue(paths: Paths, roundId: string, reason: string): void {
  writeJson(join(paths.state, "needs-lead", roundId + ".json"), { roundId, reason });
}

export async function collect(paths: Paths, deps: Dependencies): Promise<CollectionReceipt[]> {
  return withWriterLock(paths.state, async () => {
    const { runtime, committer } = deps;
    const ledger = readRoundLedger<Journal>(paths);
    if (ledger.problems.size) return [...ledger.problems].map(([roundId, reason]) => {
      recordLeadIssue(paths, roundId, reason);
      return { roundId, status: "pending", stage: reason };
    });
    const journals = [...ledger.journals.values()];
    const receipts: CollectionReceipt[] = [];
    await deps.recoverBindings?.();
    for (const journal of journals) {
      if (journal.phase !== "committed" && journal.phase !== "gap") {
        const result = await advance(paths, journal, deps);
        receipts.push(result);
        if (result.status === "pending" || result.roundId === utcDate(runtime.now())) return receipts;
      }
    }

    const now = runtime.now();
    const id = utcDate(now);
    const existing = journals.find(journal => journal.id === id);
    if (existing) return [...receipts, await advance(paths, existing, deps)];
    const sequence = journals.reduce((previous, journal) => journal.phase === "committed" ? Math.max(previous, journal.sequence) : previous, 0) + 1;
    const start = Date.parse(id + "T14:00:00Z");
    const dayEnds = Date.parse(id + "T00:00:00Z") + DAY;
    const gapsDirectory = join(paths.state, "gaps");
    const gapPath = join(gapsDirectory, id + ".json");
    if (existsSync(gapPath)) {
      return [...receipts, { roundId: id, status: "gap", stage: "collection-window" }];
    }
    const early = now < start;
    if (early && !(sequence === 1 && deps.openFirstRoundEarly)) {
      return [...receipts, { roundId: id, status: "outside-window" }];
    }

    const planFile = existsSync(paths.plan) ? readJson<PanelPlan>(paths.plan) : undefined;
    const window = collectionWindow(planFile, sequence);
    if (sequence === 1 && now > dayEnds - window) {
      writeJson(gapPath, { roundId: id, reason: "first-window-cannot-fit" } satisfies GapAudit, true);
      return [...receipts, { roundId: id, status: "gap", stage: "collection-window" }];
    }
    const closeAt = Math.min(dayEnds, (sequence === 1 ? now : start) + window);
    if (now >= closeAt - CANDIDATE_TIME - CALL_TIMEOUT) {
      return [...receipts, { roundId: id, status: "outside-window" }];
    }

    const plan = planFile;
    if (plan?.version !== 1 || plan.mode !== "panel" || ![2, 3].includes(plan.repeats) || !plan.members.length) {
      throw new RunError("A current panel plan is required");
    }
    if (plan.selectedAt.slice(0, 10) > id) throw new RunError("Frozen plan is dated after the claim");
    if (new Set(plan.members.map(member => member.id)).size !== plan.members.length) {
      throw new RunError("Frozen panel plan has duplicate member IDs");
    }
    await deps.onOpening?.(plan, sequence, now, closeAt);
    const cluster = await committer.chooseCluster();
    if (utcDate(runtime.now()) !== id || runtime.now() >= closeAt - CANDIDATE_TIME - CALL_TIMEOUT) {
      return [...receipts, { roundId: id, status: "outside-window" }];
    }
    const previous = journals.filter(journal => journal.phase === "committed").at(-1);
    const gapsBefore: string[] = [];
    if (previous) {
      for (let date = Date.parse(previous.id) + DAY; date < Date.parse(id); date += DAY) gapsBefore.push(utcDate(date));
    } else {
      const skipped = jsonFiles(gapsDirectory).map(path => readJson<{ roundId: string }>(path).roundId);
      gapsBefore.push(...new Set([...skipped, ...journals.filter(journal => journal.phase === "gap").map(journal => journal.id)]));
      gapsBefore.sort();
    }
    const journal: Journal = {
      id, sequence, cluster, plan, version: JOURNAL_VERSION, phase: "collecting",
      claimedAt: stamp(runtime.now()), closesAt: stamp(closeAt), gapsBefore,
      scheduleException: sequence !== 1 || now === start ? null
        : early ? "first-round-before-start" : "first-round-after-start",
    };
    writeJson(join(paths.journals, id + ".json"), journal, true);
    return [...receipts, await advance(paths, journal, deps)];
  });
}
