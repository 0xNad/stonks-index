import { existsSync, lstatSync, realpathSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { RunError } from "../core/errors";
import type { MarketUniverse, PanelMember } from "../core/types";
import { privacyGuard } from "../guard";
import type { Guard } from "../guard";
import type { MemberGapReason, ModelProvider, RoundCanaryGap } from "../panel";
import { CanaryBudgetExpired, instructionCanary, preflight } from "../panel/canary";
import type { CanaryCheck, PreflightReceipt } from "../panel/canary";
import { PINS, isToolId } from "../panel/catalog";
import type { ToolId } from "../panel/catalog";
import { sandboxProfile } from "../panel/commands";
import type { ToolConfig } from "../panel/commands";
import { PanelBindingRecovery, activeMembers, execute, isOutside, panelRunner, utcInstant, validateConfig } from "../panel/runner";
import type { Execute, PanelConfig } from "../panel/runner";
import { freezeBasket, readFrozenBasket, validFrozenBasket } from "../rounds/basket";
import { JOURNAL_VERSION } from "../rounds/commit";
import type { Runtime } from "../rounds/collector";
import { measurePanel, roundZero } from "../rounds/probe";
import { trialQuestions } from "../rounds/trial";
import type { QuestionTrialReport } from "../rounds/trial";
import type { QuestionSet } from "../questions";
import type { Meter, TrialProgress } from "../rounds/probe";
import { PANEL_WINDOW, collectionWindow, incompleteLoadError, incompleteObservation, overTrialCeiling, planCapacity } from "../rounds/usage";
import type { MeterReading, PanelPlan, Slate, Trial } from "../rounds/usage";
import { jsonFiles, readJson, stamp, utcDate, writerLockContext, writeJson } from "../storage";
import type { Paths } from "../storage";

const claudeGapEnd = Date.parse("2026-12-06T13:00:00Z");
const changedToolGap = "tool-changed-preflight-failed";
const safePreview: ToolConfig = {
  executable: "/tool/bin/model", install: "/tool", authHook: "/unused", authVerifiedAt: "2000-01-01T00:00:00Z", sandbox: true,
};

export function profilePreview() {
  return sandboxProfile(safePreview, { root: "/call", home: "/call/home", cwd: "/call/work", temporary: "/call/tmp" });
}

function privateFile(state: string, name: string, checkout: string): string {
  const path = join(state, name);
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || !isOutside(checkout, realpathSync(path))) throw Error();
  } catch {
    throw new RunError("A private mini configuration file is missing or unsafe");
  }
  return path;
}

export function collectorMarkers(state: string): string[] {
  return readJson<string[]>(privateFile(state, "privacy-markers.json", realpathSync(".")));
}

export function collectorGuard(paths: Paths): Guard {
  // The panel's member names are public words: models name themselves and each other in their answers.
  return privacyGuard({ username: userInfo().username, hostname: hostname(),
    markers: collectorMarkers(paths.state), publicNames: Object.keys(PINS) });
}

export function livePanel(paths: Paths, runtime: Runtime, run: Execute = execute) {
  const checkout = realpathSync(".");
  const configuration = () => {
    const config = readJson<PanelConfig>(privateFile(paths.state, "panel.json", checkout));
    validateConfig(config, checkout);
    return config;
  };
  const runner = panelRunner(checkout, run);
  const receiptPath = (id: ToolId) => join(paths.state, "preflight", id + ".json");

  async function recoverRoundBindings(log = console.error) {
    await runner.recoverBindings(blocked => {
      const date = utcDate(runtime.now());
      const newlyRecorded: ToolId[] = [];
      const eventFailed: ToolId[] = [];
      for (const tool of blocked) {
        const file = join(paths.state, "method-events", `${date}-${tool}-binding-recovery.json`);
        if (existsSync(file)) continue;
        try {
          writeJson(file, { date, tool, code: "sign-in-release-blocked" }, true);
          newlyRecorded.push(tool);
        } catch {
          eventFailed.push(tool);
        }
      }
      const messages = [];
      if (newlyRecorded.length) messages.push(`recorded in method-events for ${newlyRecorded.join(", ")}`);
      if (eventFailed.length) messages.push(`could not write method-events for ${eventFailed.join(", ")}`);
      if (messages.length) log(`${date} sign-in release needs the lead (${messages.join(". ")}).`);
    });
  }

  async function check(id: ToolId, signal?: AbortSignal) {
    const tool = configuration().tools[id];
    if (!tool) throw new RunError("Tool needs a mini panel binding");
    writeJson(receiptPath(id), { tool: id, date: stamp(runtime.now()), passed: false });
    const receipt = await preflight(runner, id, tool, runtime.now(), signal);
    writeJson(join(paths.state, "method-events", receipt.date + "-" + id + "-isolation.json"), receipt, true);
    writeJson(receiptPath(id), receipt);
    return receipt;
  }

  async function verifyTool(config: PanelConfig, member: PanelMember, now: number) {
    const id = member.id;
    if (!isToolId(id) || member.model !== PINS[id].model || !activeMembers(config, now).some(active => active.id === id)) return null;
    const tool = config.tools[id];
    if (!tool || !existsSync(receiptPath(id))) return null;
    try {
      const receipt = readJson<PreflightReceipt>(receiptPath(id));
      if (receipt.version !== 1 || receipt.passed !== true || receipt.signedIn !== true || receipt.pin !== true
        || receipt.nativeSearch !== true || receipt.tool !== id || receipt.authAttested !== true
        || receipt.readRefused.outsideHome !== true || receipt.readRefused.insideHome !== true
        || !Array.isArray(receipt.canary) || !receipt.canary.length
        || receipt.canary.some(check => check.control !== true || check.isolated !== true)
        || !utcInstant(receipt.date) || Date.parse(receipt.date) > now || Date.parse(tool.authVerifiedAt) > now
        || typeof receipt.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(receipt.fingerprint)) return null;
      const version = await runner.version(id, tool);
      return { id, tool, stale: receipt.fingerprint !== await runner.fingerprint(id, tool, version) };
    } catch { return null; }
  }

  async function verified(config: PanelConfig, choices: readonly PanelMember[], now: number) {
    const entries = await Promise.all(choices.map(async member => {
      const result = await verifyTool(config, member, now);
      return result && !result.stale ? [result.id, result.tool] as const : null;
    }));
    return Object.fromEntries(entries.filter(entry => entry !== null));
  }

  function meterFor(config: PanelConfig): Meter {
    return async (member, slate) => {
      if (!config.meterHook) return null;
      let hook: string;
      try {
        hook = realpathSync(config.meterHook);
        if (!isOutside(checkout, hook) || (lstatSync(hook).mode & 0o022) !== 0) throw Error();
        const result = await run({
          cmd: [hook, member.id, slate], cwd: paths.state, env: { PATH: "/usr/bin:/bin", TZ: "UTC" },
        }, AbortSignal.timeout(15_000));
        if (result.exitCode !== 0 || result.interrupted) throw Error();
        const reading = JSON.parse(result.stdout) as MeterReading | null;
        if (reading === null) return null;
        if (!Number.isFinite(reading.weeklyUsedPct) || reading.weeklyUsedPct < 0 || reading.weeklyUsedPct > 100
          || !utcInstant(reading.resetAt) || (reading.shorterResetAt !== undefined && !utcInstant(reading.shorterResetAt))
          || typeof reading.sharedUse !== "boolean") throw Error();
        const { weeklyUsedPct, resetAt, shorterResetAt, sharedUse } = reading;
        return { weeklyUsedPct, resetAt, shorterResetAt, sharedUse };
      } catch { throw new RunError("Mini meter hook failed or returned invalid data"); }
    };
  }

  function lastSequence(allowPending = false): number {
    return Math.max(0, ...jsonFiles(paths.journals).map(path => {
      const journal = readJson<{ version: number; phase: string; sequence: number }>(path);
      if (journal?.version !== JOURNAL_VERSION) throw new RunError("Journal version needs the lead");
      if (!allowPending && (journal.phase === "collecting" || journal.phase === "committing")) {
        throw new RunError("Resolve the pending round before measuring again");
      }
      return journal.phase === "committed" ? journal.sequence : 0;
    }));
  }

  async function load(refresh: boolean, capture: () => Promise<MarketUniverse>) {
    if (!refresh && existsSync(paths.plan)) {
      const plan = readJson<PanelPlan>(paths.plan);
      if (plan?.version !== 1 || plan.mode !== "panel") throw new RunError("Run round zero with --refresh to create a CLI panel plan");
      return { plan, reused: true };
    }
    if (!refresh && existsSync(paths.probe)) throw new RunError("A prior load trial exists. Review it before running round zero with --refresh");
    const measuredAfter = lastSequence();
    const config = configuration();
    const now = runtime.now();
    const hasAcceptedClaudeGap = config.acceptClaudeGapUntil && Date.parse(config.acceptClaudeGapUntil) <= claudeGapEnd
      && now < Date.parse(config.acceptClaudeGapUntil);
    const members = activeMembers(config, now);
    const tools = await verified(config, members, now);
    let knownLimited = false;
    if (hasAcceptedClaudeGap && !tools.claude && config.tools.claude && existsSync(receiptPath("claude"))) {
      const previous = readJson<PreflightReceipt>(receiptPath("claude"));
      knownLimited = previous.version === 1 && previous.tool === "claude" && previous.failure === "plan-limit"
        && Date.parse(previous.date) <= now && now - Date.parse(previous.date) < 86_400_000;
    }
    if (!members.length || members.some(member => !tools[member.id] && !(member.id === "claude" && knownLimited))) {
      throw new RunError("Panel needs passing current tool preflights or dated exclusions");
    }
    let basket = readFrozenBasket(paths.state);
    if (!basket) {
      const universe = await capture();
      basket = freezeBasket(paths.state, universe, runtime.now());
      if (!basket) throw new RunError(`The basket capture came back short (missing: ${universe.missing.join(", ") || "none reported"})`);
    }
    const provider = runner.provider(tools);
    const models: ModelProvider = { ask(member, question, signal) {
      return member.id === "claude" && knownLimited
        ? Promise.resolve({ kind: "unavailable", code: "plan-limit", dispatched: false })
        : provider.ask(member, question, signal);
    } };
    const result = await roundZero(models, members, basket, meterFor(config), runtime,
      measuredAfter, hasAcceptedClaudeGap ? ["claude"] : [], report => writeJson(paths.probe, report));
    if (result.plan.coverage?.claude?.status === "unavailable") result.plan.claudeGapUntil = config.acceptClaudeGapUntil;
    writeJson(join(paths.state, "method-events", result.plan.selectedAt + "-panel-plan.json"), {
      date: result.plan.selectedAt, code: "panel-plan", members: result.plan.members, coverage: result.plan.coverage,
      repeats: result.plan.repeats, framingWindowMs: result.plan.framingWindowMs, event: result.plan.event, claudeGapUntil: result.plan.claudeGapUntil, geminiAdmission: config.geminiAdmission, exclusions: config.exclusions,
    }, true);
    writeJson(paths.plan, result.plan);
    return result;
  }

  async function admit(id: ToolId) {
    const previous = admissionPlan(paths.plan, runtime.now());
    const basket = admissionBasket(paths.state);
    const config = configuration();
    const now = runtime.now();
    const member = activeMembers(config, now).find(member => member.id === id);
    if (!member) throw new RunError(`Panel tool ${id} is not active`);
    if (previous.members.some(member => member.id === id)) throw new RunError(`Panel tool ${id} is already in the plan`);
    const tools = await verified(config, [member], now);
    if (!tools[id]) throw new RunError(`Panel tool ${id} needs a passing current preflight`);

    collectorGuard(paths);
    const measuredAfterSequence = lastSequence(true);
    const reportPath = join(paths.state, "admission-trials", `${stamp(now)}-${id}-${crypto.randomUUID()}.json`);
    const checkCeiling = (slate: Slate, trial: Trial) => {
      if (overTrialCeiling(trial.weeklyPct, previous.repeats, slate)) {
        throw new RunError(`Panel tool ${id} exceeds the usage ceiling at ${previous.repeats} repeats`);
      }
    };
    // Write progress as it happens, so an interrupted admission still leaves its trials; the last write is terminal.
    let progress: TrialProgress = { version: 1, startedAt: stamp(now), status: "measuring-daily" };
    let measured: Awaited<ReturnType<typeof measurePanel>>;
    let plan: PanelPlan;
    try {
      measured = await measurePanel(runner.provider(tools), [member], basket, meterFor(config), runtime, [], report => {
        progress = report;
        writeJson(reportPath, report);
      }, daily => {
        progress = { ...progress, daily };
        const trial = daily.byTool[id]!;
        const failure = incompleteObservation(id, "daily", trial);
        if (failure) throw incompleteLoadError([failure]);
        checkCeiling("daily", trial);
      });
      const { report, selectedAt: at, framingWindowMs, selection } = measured;
      checkCeiling("framing", report.framing.byTool[id]!);
      plan = {
        ...previous,
        members: [...previous.members, member],
        coverage: { ...previous.coverage, ...selection.coverage },
        framingWindowMs: Math.max(previous.framingWindowMs ?? PANEL_WINDOW, framingWindowMs),
        admissions: [...(previous.admissions ?? []), { id, at, measuredAfterSequence }],
      };

      const exclusions = Object.fromEntries(Object.entries(config.exclusions ?? {}).filter(([, entry]) => Date.parse(entry.at) <= now));
      writeJson(join(paths.state, "method-events", at + "-" + id + "-panel-admission.json"), {
        date: at, code: "panel-admission", member, coverage: plan.coverage, repeats: plan.repeats,
        framingWindowMs: plan.framingWindowMs, exclusions,
      }, true);
      writeJson(paths.plan, plan);
    } catch (error) {
      const reason = error instanceof RunError ? error.message : "Admission failed before completing the plan update";
      const after = progress.framing ? "framing" : progress.daily ? "daily" : undefined;
      writeJson(reportPath, { ...progress, status: "refused", after, reason });
      throw error;
    }

    const report = { ...measured.report, status: "admitted" } as const;
    writeJson(reportPath, report);
    return { report, plan };
  }

  /** Ask a set's new open questions of every verified member, writing the report only into private rehearsal state. */
  async function trial(set: QuestionSet, rehearsalState: string): Promise<QuestionTrialReport> {
    const config = configuration();
    const now = runtime.now();
    const members = activeMembers(config, now);
    const tools = await verified(config, members, now);
    const ready = members.filter(member => tools[member.id]);
    if (!ready.length) throw new RunError("The question trial needs at least one member with a passing current preflight");
    const reportPath = join(rehearsalState, "question-trials", `${stamp(now)}-${set.id}.json`);
    return trialQuestions(runner.provider(tools), ready, set, 2, runtime, report => writeJson(reportPath, report));
  }

  function models(roundId: string, startedMembers: ReadonlySet<string>): ModelProvider {
    type Prepared = { tool: ToolConfig; provider: ModelProvider } | { reason: MemberGapReason };
    const prepared = new Map<ToolId, Promise<Prepared>>();
    async function prepare(id: ToolId, member: PanelMember, signal: AbortSignal): Promise<Prepared> {
      const attempt = join(paths.state, "preflight-rechecks", roundId, id + ".json");
      let verified = await verifyTool(configuration(), member, runtime.now());
      if (verified && !verified.stale) return { tool: verified.tool, provider: runner.provider({ [id]: verified.tool }) };
      if (existsSync(attempt)) {
        const { passed } = readJson<{ passed: boolean }>(attempt);
        return { reason: passed ? "tool-unverified" : changedToolGap };
      }
      if (!verified?.stale || startedMembers.has(id) || signal.aborted) return { reason: "tool-unverified" };

      if (writerLockContext()?.directory !== paths.state) throw new RunError("Round preflight requires the collector lock");
      // Reserve the one re-check before probing so a restarted collection cannot repeat it.
      const reservation = { roundId, member: id, startedAt: stamp(runtime.now()), passed: false };
      writeJson(attempt, reservation, true);
      try {
        if (!(await check(id, signal)).passed) return { reason: changedToolGap };
        verified = await verifyTool(configuration(), member, runtime.now());
        if (!verified || verified.stale) return { reason: changedToolGap };
        writeJson(attempt, { ...reservation, passed: true });
      } catch {
        // withArea already kept any area a recovery record points to; skip this member, not the round.
        return { reason: changedToolGap };
      }
      return { tool: verified.tool, provider: runner.provider({ [id]: verified.tool }) };
    }

    function forMember(member: PanelMember, signal: AbortSignal) {
      if (!isToolId(member.id) || member.model !== PINS[member.id].model) {
        return Promise.resolve({ reason: "tool-unverified" } as const);
      }
      let result = prepared.get(member.id);
      if (!result) {
        result = prepare(member.id, member, signal);
        prepared.set(member.id, result);
      }
      return result;
    }

    return {
      async beforeRound(member, signal) {
        const result = await forMember(member, signal);
        if ("reason" in result) return result.reason === changedToolGap ? result.reason : null;
        if (member.id !== "claude" || !result.tool.ownConfig) return null;
        const canary: CanaryCheck[] = [];
        let failure: "timeout:budget" | "error:aborted" | "error:probe-failed" | "error:binding-recovery" | undefined;
        try {
          await instructionCanary(runner, "claude", result.tool, signal, check => canary.push(check));
        } catch (error) {
          // withArea kept any area a recovery record points to; Claude sits this round out and the round goes on.
          if (error instanceof PanelBindingRecovery) failure = "error:binding-recovery";
          else if (error instanceof CanaryBudgetExpired) failure = "timeout:budget";
          else if (signal.aborted && error === signal.reason) failure = "error:aborted";
          else failure = "error:probe-failed";
        }
        const missingControl = !canary.length || canary.some(check => !check.control);
        // A shown token or forbidden tool is the most serious finding and names the gap, whatever ended the check.
        const leaked = canary.some(check => check.isolatedOutcome.includes("token-shown")
          || check.isolatedOutcome.includes("forbidden-tool"));
        let reason: RoundCanaryGap | null = null;
        if (leaked) reason = "canary-failed";
        else if (failure === "timeout:budget" || failure === "error:aborted") {
          reason = missingControl ? "canary-control-missing" : "canary-failed";
        } else if (failure) reason = "canary-failed";
        else if (missingControl) reason = "canary-control-missing";
        else if (canary.some(check => !check.isolated)) reason = "canary-failed";
        const date = stamp(runtime.now());
        try {
          writeJson(join(paths.state, "method-events", `${date}-${roundId}-claude-canary.json`), {
            date, code: "claude-canary", roundId, passed: reason === null, reason, canary, failure,
          }, true);
        } catch { /* Diagnostics do not control round admission. */ }
        return reason;
      },
      async ask(member, question, signal) {
        const result = await forMember(member, signal);
        if ("reason" in result) return { kind: "unavailable", code: result.reason, dispatched: false };
        return result.provider.ask(member, question, signal);
      },
    };
  }

  function readerModel(): ModelProvider {
    const tool = configuration().tools.claude;
    if (!tool || Date.parse(tool.authVerifiedAt) > runtime.now()) throw new RunError("Reader needs a mini Claude binding");
    return runner.readerProvider(tool);
  }

  async function launchCapacity(plan: PanelPlan, sequence: number, now: number, closesAt: number) {
    const config = configuration();
    const observations = await Promise.allSettled(plan.members.map(async member => [member.id, await meterFor(config)(member, "launch")] as const));
    const readings: Record<string, MeterReading> = {};
    const meterFailures: string[] = [];
    for (const [i, observation] of observations.entries()) {
      if (observation.status === "rejected") meterFailures.push(plan.members[i]!.id);
      else if (observation.value[1]) readings[observation.value[0]] = observation.value[1];
    }
    const result = { ...planCapacity(plan, now, sequence, config.reserveThrough, readings, closesAt,
      sequence === 1 ? now : Date.parse(utcDate(now) + "T14:00:00Z")), meterFailures };
    writeJson(join(paths.state, "capacity", utcDate(now) + ".json"), result);
    return result;
  }

  function dueFor(plan: PanelPlan) {
    return [...new Set(jsonFiles(join(paths.state, "remeasure")).flatMap(path => {
      const receipt = readJson<{ due: string[]; planSelectedAt: string }>(path);
      return receipt.planSelectedAt === plan.selectedAt ? receipt.due : [];
    }))].sort();
  }

  return { check, models, readerModel, load, admit, trial, launchCapacity, dueFor, recoverRoundBindings,
    recoverBindings: runner.recoverBindings };
}

function admissionPlan(path: string, now: number): PanelPlan {
  try {
    const plan = readJson<PanelPlan>(path);
    if (plan?.version !== 1 || plan.mode !== "panel" || ![2, 3].includes(plan.repeats)
      || !utcInstant(plan.selectedAt) || Date.parse(plan.selectedAt) > now
      || !Array.isArray(plan.members) || !plan.members.length
      || !plan.members.every(member => member && isToolId(member.id)
        && [member.label, member.model, member.route].every(field => typeof field === "string" && field.length))
      || new Set(plan.members.map(member => member.id)).size !== plan.members.length
      || (plan.coverage !== undefined && (!plan.coverage || typeof plan.coverage !== "object" || Array.isArray(plan.coverage)
        || Object.values(plan.coverage).some(entry => !entry || !["measured", "unmetered", "unavailable"].includes(entry.status)
          || ![entry.daily, entry.framing].every(pct => pct === null || (Number.isFinite(pct) && pct >= 0 && pct <= 100)))))
      || (plan.measuredAfterSequence !== undefined
        && (!Number.isSafeInteger(plan.measuredAfterSequence) || plan.measuredAfterSequence < 0))
      || (plan.admissions !== undefined && (!Array.isArray(plan.admissions) || plan.admissions.some(entry =>
        !entry || !isToolId(entry.id) || !utcInstant(entry.at)
        || !Number.isSafeInteger(entry.measuredAfterSequence) || entry.measuredAfterSequence < 0)))) throw Error();
    collectionWindow(plan, 1);
    return plan;
  } catch {
    throw new RunError("Admission needs a valid frozen panel plan. Run round-zero to create it or use --refresh to replace it");
  }
}

function admissionBasket(state: string) {
  try {
    const basket = readFrozenBasket(state);
    if (!Array.isArray(basket) || !basket.every(asset => asset && [asset.id, asset.name, asset.symbol]
      .every(field => typeof field === "string" && field.length)) || !validFrozenBasket(basket)) throw Error();
    return basket;
  } catch {
    throw new RunError("Admission needs a frozen six-asset basket from round-zero");
  }
}

function physicalPath(path: string): string {
  return existsSync(path) ? realpathSync(path) : join(physicalPath(dirname(path)), basename(path));
}

export function assertPrivateState(paths: Paths): void {
  const state = physicalPath(resolve(paths.state));
  const data = physicalPath(resolve(paths.data));
  if (!isOutside(realpathSync("."), state) || !isOutside(data, state)) {
    throw new RunError("Live state must be outside the checkout and public output");
  }
}
