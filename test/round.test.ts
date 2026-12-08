import { afterEach, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { livePanel } from "../src/cli/panel";
import { jsonBytes, sha256 } from "../src/core/bytes";
import { RunError } from "../src/core/errors";
import { privacyGuard } from "../src/guard";
import type { Guard } from "../src/guard";
import type { Answer, Asset, MarketUniverse, PanelMember, Proof, Repeats } from "../src/core/types";
import { claude } from "../src/panel/adapters/claude";
import { codex } from "../src/panel/adapters/codex";
import { parseOutput } from "../src/panel/adapters/events";
import { grok } from "../src/panel/adapters/grok";
import { CANARY_BUDGET_MS } from "../src/panel/canary";
import { CLAUDE_READER_MEMBER, PINS, requestModel } from "../src/panel/catalog";
import type { ToolId } from "../src/panel/catalog";
import { cleanEnvironment } from "../src/panel/commands";
import { panelRunner } from "../src/panel/runner";
import type { Execute, PanelConfig } from "../src/panel/runner";
import { selectRepeats } from "../src/rounds/usage";
import type { CallResult, MemberGapReason, ModelProvider } from "../src/panel";
import type { Committer, LandedMemo, SignedMemo } from "../src/proof";
import { verifyRound } from "../src/proof/verify";
import { pendingReaderRounds, runReaderJob } from "../src/reader";
import { QS1, questionsFor, schedule } from "../src/questions";
import { collect } from "../src/rounds/collector";
import type { PanelPlan } from "../src/rounds/collector";
import { withholdUnprovenAnswers } from "../src/rounds/commit";
import { measurePanel } from "../src/rounds/probe";
import type { TrialProgress } from "../src/rounds/probe";
import * as storage from "../src/storage";
import { MINUTE, paths, readJson, writeJson } from "../src/storage";

const temp: string[] = [];
afterEach(() => {
  for (const dir of temp.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const syntheticDate = "2026-12-05";
const signed: SignedMemo = { signature: "A".repeat(88), signer: "B".repeat(44), wire: "synthetic-wire" };
const assetIds = ["bitcoin", "ethereum", "solana", "test-one", "test-two", "test-three"];
const basket: Asset[] = assetIds.map(id => ({
  id, name: id, symbol: id, rank: null, priceUsd: null, marketCapUsd: null, volumeUsd: null,
  change7dPct: null, categories: null, homeChain: null, solanaMint: null, fetchedAt: syntheticDate + "T14:00:00.000Z",
}));

function members(size = 3): PanelMember[] {
  return Array.from({ length: size }, (_, index) => ({
    id: `test-${index}`, label: "Synthetic fixture", model: "test/pin", route: "Fixture",
  }));
}

function reply(member: PanelMember): Extract<CallResult, { kind: "answer" }> {
  return {
    kind: "answer", dispatched: true,
    answer: {
      text: "SYNTHETIC TEST BYTES\r\n",
      model: member.model, reportedModel: member.model, provider: member.route, finishReason: "stop", flags: [], citations: [],
      searchUsed: null, usage: { inputTokens: null, outputTokens: null, searches: null },
    },
  };
}

function marketFixture(capturedFrom: string, capturedTo = capturedFrom): MarketUniverse {
  return { source: "CoinGecko", capturedFrom, capturedTo, basket, global: [], solana: [], trending: [], missing: ["synthetic"] };
}

interface TestAnswerFile {
  slots: Array<{
    id: string; member: string; question: string; sample: number; terminal: string; gapReason?: MemberGapReason; answer?: Answer;
    attempts: Array<{ status: string; code?: string; dispatched?: boolean; startedAt: string }>;
  }>;
  questions: ReturnType<typeof questionsFor>;
  scheduleException: string | null;
  claimedAt: string;
  collectedTo: string;
  windowClosesAt: string;
  gapsBefore: string[];
}

function setup(options: {
  model?: Parameters<typeof collect>[1]["models"];
  repeats?: Repeats;
  guard?: Guard;
  panel?: ModelProvider;
  date?: string;
  roster?: PanelMember[];
} = {}) {
  const root = mkdtempSync(join(fs.realpathSync(tmpdir()), "stonks-round-test-"));
  temp.push(root);
  const stores = paths(join(root, "state"), join(root, "data"));
  const roster = options.roster ?? members(options.panel ? 4 : 3);
  const plan: PanelPlan = { version: 1, mode: "panel", selectedAt: "2026-12-01T00:00:00.000Z",
    members: roster, repeats: options.repeats ?? 3 };
  writeJson(stores.plan, plan, true);

  const observed = { dispatches: [] as Array<{ model: string; text: string }>, markets: 0, signed: [] as string[],
    broadcasts: [] as string[], lookups: [] as string[], landed: undefined as LandedMemo | undefined };
  let now = Date.parse(options.date ?? syntheticDate + "T14:15:00Z");
  const runtime = {
    now: () => now,
    sleep: async (ms: number) => { now += ms; },
    pollCount: 1,
  };
  const time = { set: (utc: string) => { now = Date.parse(utc); } };
  const committer: Committer = {
    async chooseCluster() { return "devnet"; },
    async sign(_cluster, memo) {
      observed.signed.push(memo);
      return signed;
    },
    async broadcast(_cluster, transaction) {
      observed.broadcasts.push(transaction.wire);
      observed.landed = { ...signed, memo: observed.signed.at(-1)!, slot: 272, blockTime: Math.floor(now / 1000) };
    },
    async lookup(_cluster, signature) {
      observed.lookups.push(signature);
      return observed.landed ? { status: "finalized", memo: observed.landed } : { status: "absent" };
    },
  };
  const model: ModelProvider = {
    async ask(member, text) {
      observed.dispatches.push({ model: member.id, text });
      const response = reply(member);
      return { kind: "answer", dispatched: true, answer: { ...response.answer, flags: [], citations: [] } };
    },
  };
  const deps = {
    models: options.panel ?? options.model ?? model, runtime, committer,
    guard: options.guard ?? privacyGuard({ username: "test-local-user", hostname: "test-local-host", markers: ["HOLD-SYNTHETIC"] }),
    market: {
      async capture(_basketIds: readonly string[]): Promise<MarketUniverse> {
        observed.markets++;
        return marketFixture(new Date(now).toISOString());
      },
      async candidates(_snapshot: MarketUniverse, _texts: string[]) { return { assets: [], unresolved: [], missing: [] }; },
    },
  };
  const answerPath = (day: string) => join(stores.rounds, day + ".answers.json");
  const journal = (day = syntheticDate) => readJson<{
    slots: TestAnswerFile["slots"]; signed?: SignedMemo; phase: string; broadcastAttempts?: number;
    market?: MarketUniverse;
  }>(join(stores.journals, day + ".json"));
  return {
    run: () => collect(stores, deps), deps, stores, observed, time, journal, answerPath, roster,
    answers: (day = syntheticDate) => readJson<TestAnswerFile>(answerPath(day)),
  };
}

async function setupRoundZero(options: { failDaily?: boolean } = {}) {
  const operation = setup({ date: syntheticDate + "T13:05:00Z" });
  const { stores, deps } = operation;
  rmSync(stores.plan);
  const install = join(dirname(stores.state), "tool");
  mkdirSync(install);
  const executable = join(install, "model");
  writeFileSync(executable, "synthetic inert tool", { mode: 0o700 });
  const at = "2026-12-01T00:00:00Z";
  const tool = { install, executable, ownConfig: true, sandbox: false, authVerifiedAt: at };
  const config: PanelConfig = { version: 1, reserveThrough: "2026-12-15T00:00:00Z", tools: { claude: tool },
    exclusions: { gpt: { at, reason: "unavailable" }, grok: { at, reason: "unavailable" } } };
  writeJson(join(stores.state, "panel.json"), config);
  const version = "claude 1.2.3";
  writeJson(join(stores.state, "preflight", "claude.json"), {
    version: 1, tool: "claude", date: at, passed: true, signedIn: true, pin: true, nativeSearch: true, authAttested: true,
    readRefused: { outsideHome: true, insideHome: true }, canary: [{ control: true, isolated: true }],
    fingerprint: await panelRunner(process.cwd()).fingerprint("claude", tool, version),
  });
  const prompts: string[] = [];
  let basketAtFirstPrompt: Buffer | undefined;
  const panel = livePanel(stores, deps.runtime, async command => {
    const prompt = command.cmd.at(-1)!;
    if (prompt === "--version") return { stdout: version, stderr: "", exitCode: 0 };
    const basketPath = join(stores.state, "basket.json");
    if (!prompts.length && existsSync(basketPath)) basketAtFirstPrompt = readFileSync(basketPath);
    prompts.push(prompt);
    if (options.failDaily && prompts.length === 1) return { stdout: "", stderr: "", exitCode: 0 };
    return { stdout: [
      { type: "system", subtype: "init", model: PINS.claude.model },
      { type: "result", subtype: "success", result: "SYNTHETIC answer" },
    ].map(event => JSON.stringify(event)).join("\n"), stderr: "", exitCode: 0 };
  });
  return {
    ...operation, prompts,
    get basketAtFirstPrompt() { return basketAtFirstPrompt; },
    load: (refresh: boolean, capture: () => Promise<MarketUniverse>) =>
      storage.withWriterLock(stores.state, () => panel.load(refresh, capture)),
  };
}

const frozenAssets = basket.map(({ id, name, symbol }) => ({ id, name, symbol }));
const freezeTime = syntheticDate + "T13:05:00.000Z";
const roundZeroUniverse = marketFixture(syntheticDate + "T13:00:00.000Z", syntheticDate + "T13:04:59.000Z");
const basketEvents = (state: string) => fs.readdirSync(join(state, "method-events")).filter(name => name.endsWith("-basket-frozen.json"));

test("daily trials record each attempt in order and cap its signal by the time left", async () => {
  const member = members(1)[0]!;
  let now = Date.parse(syntheticDate + "T13:00:00Z");
  const runtime = { now: () => now, sleep: async (ms: number) => { now += ms; }, pollCount: 1 };
  const answers = Array.from({ length: 23 }, () => ({ result: reply(member), ms: 149_000 }));
  const attempts: { result: CallResult; ms: number }[] = [
    { result: { kind: "retryable", code: "transient", dispatched: false }, ms: 11_000 },
    ...answers,
    { result: { kind: "uncertain", code: "timeout", dispatched: true }, ms: 42_000 },
  ];
  const progress: TrialProgress[] = [];
  const limits: number[] = [];
  let measuringDaily = true;
  const timeout = spyOn(AbortSignal, "timeout");
  const model: ModelProvider = {
    async ask(_member, _text, signal) {
      if (!measuringDaily) return reply(member);
      expect(timeout.mock.results.at(-1)?.value).toBe(signal);
      const { result, ms } = attempts[limits.length]!;
      limits.push(timeout.mock.calls.at(-1)![0]);
      await runtime.sleep(ms);
      return result;
    },
  };
  try {
    const trial = measurePanel(model, [member], basket, async (_member, slate) => {
      measuringDaily = slate === "daily";
      return null;
    }, runtime, [], report => progress.push(report));
    await expect(trial).rejects.toThrow("23 of 39 finished");
  } finally {
    timeout.mockRestore();
  }
  expect(limits).toEqual([...Array(24).fill(150_000), 42_000]);
  const daily = progress.at(-1)?.daily?.byTool[member.id];
  expect(daily).toMatchObject({
    wallMs: 58 * MINUTE, attempted: 24, retries: 1, finished: 23, stop: "window",
    outcomes: { "retryable:transient": 1, answer: 23, "uncertain:timeout": 1 },
  });
  expect(daily?.calls).toEqual([
    { outcome: "retryable:transient", ms: 11_000 },
    ...answers.map(({ ms }) => ({ outcome: "answer", ms })),
    { outcome: "uncertain:timeout", ms: 42_000 },
  ]);
});

async function setupAdmission(options: { callMs?: number; failure?: "daily" | "stopped" | "framing"; dailyPct?: number; framingPct?: number } = {}) {
  const operation = setup({ roster: [PINS.claude, PINS.gpt] });
  const { stores, deps, time } = operation;
  const at = "2026-12-01T00:00:00Z";
  // The runner resolves launcher paths, and macOS temp folders sit behind a symlink.
  const install = join(fs.realpathSync(dirname(stores.state)), "tool");
  mkdirSync(install);
  const executable = join(install, "model");
  const authHook = join(install, "bind");
  const meterHook = join(install, "meter");
  for (const file of [executable, authHook, meterHook]) writeFileSync(file, "synthetic inert tool", { mode: 0o700 });
  const tool = { install, executable, authHook, authVerifiedAt: at, sandbox: false };
  const configuration = join(stores.state, "panel.json");
  const config: PanelConfig = {
    version: 1, reserveThrough: "2026-12-15T00:00:00Z", tools: { grok: tool }, meterHook,
    exclusions: { gemini: { at, reason: "unavailable" }, gpt: { at: "2026-12-10T00:00:00Z", reason: "unavailable" } },
  };
  writeJson(configuration, config);
  const preflightPath = join(stores.state, "preflight", "grok.json");
  const version = "grok 1.2.3";
  const preflight = {
    version: 1, tool: "grok", date: at, passed: true, signedIn: true, pin: true, nativeSearch: true, authAttested: true,
    readRefused: { outsideHome: true, insideHome: true }, canary: [{ control: true, isolated: true }],
    fingerprint: await panelRunner(process.cwd()).fingerprint("grok", tool, version),
  };
  writeJson(preflightPath, preflight);
  const basketPath = join(stores.state, "basket.json");
  writeJson(basketPath, frozenAssets);
  writeJson(join(stores.state, "privacy-markers.json"), []);
  writeJson(stores.probe, { synthetic: "original round-zero report" }, true);
  const plan: PanelPlan = {
    ...readJson<PanelPlan>(stores.plan),
    measuredAfterSequence: 0, framingWindowMs: 61 * MINUTE,
    coverage: { claude: { status: "unmetered", daily: null, framing: null },
      gpt: { status: "measured", daily: 1, framing: 2 } },
  };
  writeJson(stores.plan, plan);
  const calls: string[] = [];
  const checks: string[] = [];
  const meters = new Map<string, number>();
  const panel = livePanel(stores, deps.runtime, async ({ cmd }) => {
    const success = (stdout = "") => ({ stdout, stderr: "", exitCode: 0 });
    expect(storage.writerLockContext()?.directory).toBe(stores.state);
    if (cmd[0] === authHook) return success();
    if (cmd[0] === meterHook) {
      expect(cmd[1]).toBe("grok");
      const slate = cmd[2]!;
      const seen = meters.get(slate) ?? 0;
      meters.set(slate, seen + 1);
      const delta = slate === "daily" ? options.dailyPct ?? 1.5 : options.framingPct ?? 2.5;
      return success(JSON.stringify({ resetAt: "2026-12-12T00:00:00Z", weeklyUsedPct: 20 + seen * delta, sharedUse: false }));
    }
    expect(cmd[0]).toBe(executable);
    if (cmd.at(-1) === "--version") {
      checks.push(cmd[0]!);
      return success(version);
    }
    expect(cmd[cmd.indexOf("--model") + 1]).toBe(requestModel("grok"));
    calls.push(cmd.at(-1)!);
    time.set(storage.stamp(deps.runtime.now() + (options.callMs ?? 1)));
    if (options.failure === "daily" && calls.length <= 3) {
      return { ...success(JSON.stringify({ type: "assistant", message: { content: [] } })), interrupted: true };
    }
    if ((options.failure === "daily" && calls.length === 4) || (options.failure === "framing" && calls.length === 40)) {
      return success(JSON.stringify({ type: "result", is_error: true, result: "SYNTHETIC invalid response" }));
    }
    if (options.failure === "stopped" && calls.length === 1) {
      return success(JSON.stringify({ type: "error", code: "plan_limit", message: "SYNTHETIC limit response" }));
    }
    return success([
      { type: "assistant", message: { content: [] } },
      { type: "result", result: "SYNTHETIC answer", modelUsage: { [PINS.grok.model]: {} } },
    ].map(event => JSON.stringify(event)).join("\n"));
  });
  return {
    ...operation, plan, config, configuration, basketPath, preflight, preflightPath, calls, checks, meters,
    admit: (id: ToolId = "grok") => storage.withWriterLock(stores.state, async () => {
      await panel.recoverBindings();
      return panel.admit(id);
    }),
  };
}

test.each([
  { callMs: 70_000, window: 62 * MINUTE },
  { callMs: 1, window: 61 * MINUTE },
])("admission measures only the new member and keeps the larger framing window ($callMs ms per call)", async ({ callMs, window }) => {
  const operation = await setupAdmission({ callMs });
  const { stores, plan, calls, checks } = operation;
  const originalReport = readFileSync(stores.probe);
  const first = await operation.run();
  expect(first[0]).toMatchObject({ status: "committed" });
  const firstJournal = readFileSync(join(stores.journals, syntheticDate + ".json"));
  operation.time.set(syntheticDate + "T17:00:00Z");
  const originalAdmission = { id: "gpt", at: plan.selectedAt, measuredAfterSequence: 0 };
  writeJson(stores.plan, { ...plan, admissions: [originalAdmission] });
  const { report, plan: admitted } = await operation.admit();

  expect(checks).toHaveLength(1);
  expect(calls).toHaveLength(90);
  expect(report.status).toBe("admitted");
  expect(Object.keys(report.daily.byTool)).toEqual(["grok"]);
  expect(Object.keys(report.framing.byTool)).toEqual(["grok"]);
  expect(report.daily.byTool.grok).toMatchObject({ slots: 39, finished: 39, outcomes: { answer: 39 } });
  expect(report.framing.byTool.grok).toMatchObject({ slots: 51, finished: 51, outcomes: { answer: 51 } });
  const at = storage.stamp(operation.deps.runtime.now());
  expect(admitted).toEqual({ ...plan, members: [...plan.members, PINS.grok], framingWindowMs: window,
    coverage: { ...plan.coverage, grok: { status: "measured", daily: 1.5, framing: 2.5 } },
    admissions: [originalAdmission, { id: "grok", at, measuredAfterSequence: 1 }] });
  expect(readJson(stores.plan)).toEqual(admitted);
  expect(readFileSync(stores.probe)).toEqual(originalReport);
  expect(readFileSync(join(stores.journals, syntheticDate + ".json"))).toEqual(firstJournal);
  const trialDirectory = join(stores.state, "admission-trials");
  const trials = fs.readdirSync(trialDirectory);
  expect(trials).toHaveLength(1);
  const trialPath = join(trialDirectory, trials[0]!);
  expect(readJson(trialPath)).toEqual(report);
  expect(fs.statSync(trialPath).mode & 0o777).toBe(0o600);
  expect(readFileSync(trialPath, "utf8")).not.toContain("SYNTHETIC answer");
  const eventPath = join(stores.state, "method-events", at + "-grok-panel-admission.json");
  expect(readJson(eventPath)).toEqual({
    date: at, code: "panel-admission", member: PINS.grok, coverage: admitted.coverage,
    repeats: plan.repeats, framingWindowMs: window, exclusions: { gemini: operation.config.exclusions!.gemini },
  });
});

test.each([
  ["excluded tool", "not active"],
  ["missing preflight", "passing current preflight"],
  ["failing preflight", "passing current preflight"],
  ["stale preflight", "passing current preflight"],
  ["existing member", "already in the plan"],
  ["no plan", "Run round-zero"],
  ["invalid plan", "Run round-zero"],
  ["no basket", "frozen six-asset basket"],
] as const)("admission refuses %s before spending calls or changing the plan", async (reason, message) => {
  const operation = await setupAdmission();
  const { stores, plan, config, configuration, preflight, preflightPath, basketPath } = operation;
  let id: ToolId = "grok";
  if (reason === "excluded tool") {
    writeJson(configuration, { ...config, exclusions: { grok: { at: preflight.date, reason: "isolation" } } });
  } else if (reason === "missing preflight") {
    rmSync(preflightPath);
  } else if (reason === "failing preflight") {
    writeJson(preflightPath, { ...preflight, passed: false });
  } else if (reason === "stale preflight") {
    writeJson(preflightPath, { ...preflight, fingerprint: "0".repeat(64) });
  } else if (reason === "existing member") {
    id = "claude";
  } else if (reason === "no plan") {
    rmSync(stores.plan);
  } else if (reason === "invalid plan") {
    writeJson(stores.plan, { ...plan, repeats: 4 });
  } else if (reason === "no basket") {
    rmSync(basketPath);
  }
  const before = existsSync(stores.plan) ? readFileSync(stores.plan) : null;
  const refusal = operation.admit(id);
  await expect(refusal).rejects.toBeInstanceOf(RunError);
  await expect(refusal).rejects.toThrow(message);
  expect(existsSync(stores.plan) ? readFileSync(stores.plan) : null).toEqual(before);
  expect(operation.calls).toEqual([]);
  expect(existsSync(join(stores.state, "admission-trials"))).toBe(false);
  expect(existsSync(join(stores.state, "method-events"))).toBe(false);
});

test.each([
  { repeats: 3, failure: "daily", dailyPct: 1.5, calls: 39, finished: 35,
    outcomes: { answer: 35, "uncertain:timeout": 3, "error:invalid-output": 1 },
    message: "Round zero needs complete, same-period load observations (grok daily: 35 of 39 finished; uncertain:timeout 3, error:invalid-output 1)" },
  { repeats: 3, failure: "stopped", dailyPct: 1.5, calls: 1, finished: 0,
    outcomes: { "unavailable:plan-limit": 1 },
    message: "Round zero needs complete, same-period load observations (grok daily: 0 of 39 finished; unavailable:plan-limit 1)" },
  { repeats: 3, dailyPct: 2.01, calls: 39, finished: 39, outcomes: { answer: 39 },
    message: "Panel tool grok exceeds the usage ceiling at 3 repeats" },
  { repeats: 2, dailyPct: 3.01, calls: 39, finished: 39, outcomes: { answer: 39 },
    message: "Panel tool grok exceeds the usage ceiling at 2 repeats" },
] as const)("daily refusal skips framing and leaves the $repeats-repeat plan byte-identical ($message)", async options => {
  const operation = await setupAdmission(options);
  const { stores, plan, calls, meters } = operation;
  writeJson(stores.plan, { ...plan, repeats: options.repeats });
  const before = readFileSync(stores.plan);
  const beforeReport = readFileSync(stores.probe);
  const refusal = operation.admit();
  await expect(refusal).rejects.toBeInstanceOf(RunError);
  await expect(refusal).rejects.toThrow(options.message);
  expect(calls).toHaveLength(options.calls);
  expect([...meters]).toEqual([["daily", 2]]);
  expect(readFileSync(stores.plan)).toEqual(before);
  expect(readFileSync(stores.probe)).toEqual(beforeReport);
  const directory = join(stores.state, "admission-trials");
  const receipts = fs.readdirSync(directory);
  expect(receipts).toHaveLength(1);
  const path = join(directory, receipts[0]!);
  const report = readJson<{ framing?: unknown }>(path);
  expect(report).toMatchObject({ status: "refused", after: "daily", reason: options.message, daily: { byTool: {
    grok: { slots: 39, finished: options.finished, outcomes: options.outcomes },
  } } });
  expect(report.framing).toBeUndefined();
  expect(readFileSync(path, "utf8")).not.toContain("SYNTHETIC");
  expect(existsSync(join(stores.state, "method-events"))).toBe(false);
});

test.each([
  { failure: "framing", reason: "Round zero needs complete, same-period load observations (grok framing: 50 of 51 finished; error:invalid-output 1)" },
  { framingPct: 3.01, reason: "Panel tool grok exceeds the usage ceiling at 3 repeats" },
] as const)("a refusal after framing keeps both trials in the terminal receipt ($reason)", async options => {
  const operation = await setupAdmission(options);
  const { stores } = operation;
  const before = readFileSync(stores.plan);
  await expect(operation.admit()).rejects.toThrow(options.reason);
  expect(operation.calls).toHaveLength(90);
  expect(readFileSync(stores.plan)).toEqual(before);
  expect(existsSync(join(stores.state, "method-events"))).toBe(false);
  const directory = join(stores.state, "admission-trials");
  const receipts = fs.readdirSync(directory);
  expect(receipts).toHaveLength(1);
  expect(readJson(join(directory, receipts[0]!))).toMatchObject({ status: "refused", after: "framing", reason: options.reason,
    daily: { byTool: { grok: { finished: 39, outcomes: { answer: 39 } } } }, framing: { byTool: { grok: { slots: 51 } } },
  });
});

test("admission accepts a three-repeat trial whose projected cost fits the frozen two-repeat plan", async () => {
  const operation = await setupAdmission({ dailyPct: 3 });
  writeJson(operation.stores.plan, { ...operation.plan, repeats: 2 });
  expect((await operation.admit()).plan).toMatchObject({ repeats: 2, coverage: { grok: { daily: 3 } } });
});

test("a claimed round resumes with its journal plan and the next claim uses the admitted roster", async () => {
  const operation = await setupAdmission();
  const { stores, deps, time } = operation;
  const journalPath = join(stores.journals, syntheticDate + ".json");
  const capture = deps.market.capture;
  deps.market.capture = async () => { throw new Error("synthetic stop after claim"); };
  await expect(operation.run()).rejects.toThrow("synthetic stop after claim");
  const claimed = readFileSync(journalPath);
  expect(readJson<{ plan: PanelPlan }>(journalPath).plan).toEqual(operation.plan);

  await operation.admit();
  expect(readFileSync(journalPath)).toEqual(claimed);
  deps.market.capture = capture;
  expect((await operation.run())[0]).toMatchObject({ status: "committed" });
  expect(new Set(operation.answers().slots.map(slot => slot.member))).toEqual(new Set(["claude", "gpt"]));
  expect(readJson<{ plan: PanelPlan }>(journalPath).plan).toEqual(operation.plan);

  const next = "2026-12-06";
  time.set(next + "T14:00:00Z");
  expect((await operation.run())[0]).toMatchObject({ status: "committed" });
  expect(readJson<{ plan: PanelPlan }>(join(stores.journals, next + ".json")).plan).toEqual(readJson(stores.plan));
  expect(new Set(operation.answers(next).slots.map(slot => slot.member))).toEqual(new Set(["claude", "gpt", "grok"]));
});

test("round zero freezes the basket and records its capture before measuring", async () => {
  const operation = await setupRoundZero();
  const { stores, prompts, load } = operation;
  let captures = 0;
  const result = await load(false, async () => {
    captures++;
    expect(prompts).toEqual([]);
    expect(existsSync(stores.probe)).toBe(false);
    return roundZeroUniverse;
  });
  expect(captures).toBe(1);
  expect(result).toMatchObject({ report: { status: "measured" } });
  expect(readJson(stores.probe)).toMatchObject({ status: "measured",
    daily: { byTool: { claude: { outcomes: { answer: 39 } } } },
    framing: { byTool: { claude: { outcomes: { answer: 51 } } } },
  });
  expect(prompts).toHaveLength(90);
  const frozenBytes = Buffer.from(jsonBytes(frozenAssets));
  expect(operation.basketAtFirstPrompt).toEqual(frozenBytes);
  expect(readFileSync(join(stores.state, "basket.json"))).toEqual(frozenBytes);
  const events = basketEvents(stores.state);
  expect(events).toEqual([freezeTime + "-basket-frozen.json"]);
  expect(readJson(join(stores.state, "method-events", events[0]!))).toEqual({
    date: freezeTime, code: "basket-frozen", basket: frozenAssets, source: "CoinGecko",
    capturedFrom: roundZeroUniverse.capturedFrom, capturedTo: roundZeroUniverse.capturedTo, missing: ["synthetic"],
  });
});

test("round zero measures framing even after an incomplete daily trial", async () => {
  const { stores, prompts, load } = await setupRoundZero({ failDaily: true });
  await expect(load(false, async () => roundZeroUniverse)).rejects.toThrow(
    "Round zero needs complete, same-period load observations (claude daily: 38 of 39 finished; error:invalid-output 1)",
  );
  expect(prompts).toHaveLength(90);
  expect(readJson(stores.probe)).toMatchObject({ status: "measured",
    daily: { byTool: { claude: { finished: 38, outcomes: { answer: 38, "error:invalid-output": 1 } } } },
    framing: { byTool: { claude: { finished: 51, outcomes: { answer: 51 } } } },
  });
  expect(existsSync(stores.plan)).toBe(false);
});

test("round zero --refresh reuses the frozen basket without another capture", async () => {
  const { stores, time, load, prompts } = await setupRoundZero();
  const first = await load(false, async () => roundZeroUniverse);
  time.set(syntheticDate + "T13:45:00Z");
  const refreshed = await load(true, async () => { throw new Error("unexpected capture"); });
  expect(refreshed.plan.selectedAt).not.toBe(first.plan.selectedAt);
  expect(prompts).toHaveLength(180);
  expect(readJson(join(stores.state, "basket.json"))).toEqual(frozenAssets);
  expect(basketEvents(stores.state)).toEqual([freezeTime + "-basket-frozen.json"]);
});

test("a short round zero capture reports missing pieces and freezes nothing", async () => {
  const { stores, load, prompts } = await setupRoundZero();
  await expect(load(false, async () => ({ ...roundZeroUniverse, basket: basket.slice(0, 5),
    missing: ["solana-ecosystem", "trending"],
  }))).rejects.toThrow(new RunError("The basket capture came back short (missing: solana-ecosystem, trending)"));
  expect(prompts).toEqual([]);
  for (const path of [join(stores.state, "basket.json"), join(stores.state, "method-events"), stores.probe, stores.plan]) {
    expect(existsSync(path)).toBe(false);
  }
});

test("the collector captures prices for the basket frozen by round zero without refreezing it", async () => {
  const operation = await setupRoundZero();
  await operation.load(false, async () => roundZeroUniverse);
  operation.time.set(syntheticDate + "T14:15:00Z");
  const captured: Array<readonly string[]> = [];
  operation.deps.market.capture = async ids => {
    captured.push(ids);
    return { ...marketFixture(syntheticDate + "T14:15:00.000Z"), basket: [] };
  };
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  expect(captured).toEqual([assetIds]);
  expect(operation.answers().questions).toEqual(questionsFor(QS1, 1, frozenAssets));
  expect(readJson(join(operation.stores.state, "basket.json"))).toEqual(frozenAssets);
  expect(basketEvents(operation.stores.state)).toEqual([freezeTime + "-basket-frozen.json"]);
});

test("without a frozen basket the collector holds a short capture and freezes a complete retry", async () => {
  const operation = setup();
  const capture = operation.deps.market.capture;
  operation.deps.market.capture = async ids => ({ ...await capture(ids), basket: basket.slice(0, 5) });
  expect(await operation.run()).toEqual([{ roundId: syntheticDate, status: "pending", stage: "basket-eligibility" }]);
  expect(existsSync(join(operation.stores.state, "basket.json"))).toBe(false);
  expect(existsSync(join(operation.stores.state, "method-events"))).toBe(false);
  operation.deps.market.capture = capture;
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  expect(readJson(join(operation.stores.state, "basket.json"))).toEqual(frozenAssets);
  expect(basketEvents(operation.stores.state)).toEqual([syntheticDate + "T14:15:00.000Z-basket-frozen.json"]);
});

test("all cadences and repeat counts with both panels freeze a seeded slate", () => {
  for (const size of [3, 4]) {
    for (const repeats of [2, 3] as Repeats[]) {
      for (const sequence of [1, 2, 7, 8, 9, 15]) {
        const questions = questionsFor(QS1, sequence, basket);
        const slate = schedule(syntheticDate, questions, members(size), repeats);
        const groups = questions.map(question => question.group);
        expect(groups.filter(group => group === "open")).toHaveLength(6);
        expect(groups.filter(group => group === "verdict")).toHaveLength(6);
        expect(groups.filter(group => group === "house")).toHaveLength(1);
        expect(groups.filter(group => group === "framing")).toHaveLength([1, 8, 15].includes(sequence) ? 4 : 0);
        expect(slate).toHaveLength(questions.length * size * repeats);
        expect(new Set(slate.map(slot => slot.id)).size).toBe(slate.length);
        expect(schedule(syntheticDate, questions, members(size), repeats)).toEqual(slate);
        expect(schedule("2026-12-06", questions, members(size), repeats)).not.toEqual(slate);
      }
    }
  }
});

test("the four-tool panel dispatches 51 framing and 39 daily calls per tool, one at a time", async () => {
  const active = new Set<string>();
  const calls = new Map<string, number>();
  let peak = 0;
  const operation = setup({ panel: {
    async ask(member) {
      expect(active.has(member.id)).toBe(false);
      active.add(member.id);
      peak = Math.max(peak, active.size);
      calls.set(member.id, (calls.get(member.id) ?? 0) + 1);
      await Promise.resolve();
      active.delete(member.id);
      return reply(member);
    },
  } });
  for (const [sequence, day, perTool, closesAt] of [
    [1, syntheticDate, 51, "T15:15:00.000Z"],
    [2, "2026-12-06", 39, "T15:00:00.000Z"],
  ] as const) {
    if (sequence > 1) operation.time.set(day + "T14:00:00Z");
    calls.clear();
    const [receipt] = await operation.run();
    expect(receipt).toMatchObject({ status: "committed", proof: { sequence } });
    expect([...calls.values()]).toEqual(Array(4).fill(perTool));
    const answers = operation.answers(day);
    expect(answers.windowClosesAt).toBe(day + closesAt);
    expect(answers.slots).toHaveLength(perTool * 4);
    expect(answers.slots.every(slot => slot.terminal === "answer" && slot.attempts.length === 1)).toBe(true);
    expect(answers).not.toHaveProperty("budget");
    expect(await verifyRound(operation.stores, day)).toMatchObject({ ok: true });
  }
  expect(peak).toBe(4);
});

test("duplicate member IDs fail before claiming a panel round", async () => {
  let calls = 0;
  const operation = setup({ panel: { async ask(member) { calls++; return reply(member); } } });
  const plan = readJson<PanelPlan>(operation.stores.plan);
  plan.members[3] = { ...plan.members[3]!, id: plan.members[0]!.id };
  writeJson(operation.stores.plan, plan);

  await expect(operation.run()).rejects.toThrow("duplicate member IDs");
  expect(calls).toBe(0);
  expect(operation.observed.markets).toBe(0);
  expect(operation.observed.signed).toHaveLength(0);
  expect(storage.jsonFiles(operation.stores.journals)).toEqual([]);
});

for (const reason of ["plan-limit", "signed-out"] as const) {
  test(`one tool reporting ${reason} leaves a reason on every missed slot and the round commits`, async () => {
    const calls: string[] = [];
    const operation = setup({ panel: {
      async ask(member) {
        calls.push(member.id);
        if (member.id === "test-1") return { kind: "unavailable", code: reason, dispatched: reason === "plan-limit" };
        return reply(member);
      },
    } });
    expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
    expect(calls.filter(member => member === "test-1")).toHaveLength(1);
    expect(calls).toHaveLength(1 + 3 * 51);
    const { slots } = operation.answers();
    const missed = slots.filter(slot => slot.member === "test-1");
    expect(missed).toHaveLength(51);
    expect(missed.every(slot => slot.terminal === "member-unavailable" && slot.gapReason === reason)).toBe(true);
    expect(missed.flatMap(slot => slot.attempts)).toEqual([
      expect.objectContaining({ status: "unavailable", code: reason, dispatched: reason === "plan-limit" }),
    ]);
    expect(slots.filter(slot => slot.member !== "test-1" && slot.terminal === "answer")).toHaveLength(3 * 51);
  });
}

test("a panel signed out before every dispatch is an audited gap with no proof", async () => {
  const operation = setup({ panel: {
    async ask() { return { kind: "unavailable", code: "signed-out", dispatched: false }; },
  } });
  const gap = [{ roundId: syntheticDate, status: "gap" as const, stage: "no-dispatch" }];
  expect(await operation.run()).toEqual(gap);
  expect(await operation.run()).toEqual(gap);
  const journal = operation.journal();
  expect(journal.phase).toBe("gap");
  expect(journal.slots).toHaveLength(204);
  expect(journal.slots.every(slot => slot.gapReason === "signed-out")).toBe(true);
  expect(operation.observed.signed).toHaveLength(0);
  expect(existsSync(join(operation.stores.proofs, syntheticDate + ".json"))).toBe(false);
});

test("a response after the panel hour is recorded as an error without its answer", async () => {
  const operation = setup({ panel: {
    async ask(member) {
      operation.time.set(syntheticDate + "T15:15:01Z");
      return reply(member);
    },
  } });
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  const dispatched = operation.answers().slots.filter(slot => slot.attempts.length);
  expect(dispatched).toEqual([expect.objectContaining({ terminal: "error",
    attempts: [expect.objectContaining({ status: "error", code: "answer-outside-window" })] })]);
  expect(dispatched[0]).not.toHaveProperty("answer");
});

test("round calls get 150 seconds or the remaining call window, then leave window gaps", async () => {
  const operation = setup({ roster: members(1) });
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  const next = "2026-12-06";
  operation.time.set(next + "T14:55:25Z");
  const limits: number[] = [];
  const timeout = spyOn(AbortSignal, "timeout");
  operation.deps.models = {
    async ask(member, _text, signal) {
      expect(timeout.mock.results.at(-1)?.value).toBe(signal);
      limits.push(timeout.mock.calls.at(-1)![0]);
      if (limits.length === 1) {
        await operation.deps.runtime.sleep(125_000);
        return reply(member);
      }
      await operation.deps.runtime.sleep(30_000);
      return { kind: "uncertain", code: "timeout", dispatched: true };
    },
  };
  try {
    expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  } finally {
    timeout.mockRestore();
  }
  expect(limits).toEqual([150_000, 30_000]);
  const { slots } = operation.answers(next);
  expect(slots[0]?.terminal).toBe("answer");
  expect(slots[1]).toMatchObject({ terminal: "uncertain", attempts: [{ status: "uncertain", code: "timeout" }] });
  expect(slots[1]).not.toHaveProperty("answer");
  expect(slots.slice(2).map(slot => slot.terminal)).toEqual(Array(37).fill("window-skipped"));
});

test("a known failure retries twice, records all attempts and commits once", async () => {
  const operation = setup({ model: { async ask() { return { kind: "retryable", code: "transient", dispatched: true }; } } });
  // Leave the entire synthetic slate enough time to exhaust retries.
  const [receipt] = await operation.run();
  expect(receipt?.status).toBe("committed");
  const answers = operation.answers();
  expect(answers.slots).toHaveLength(153);
  for (const slot of answers.slots) {
    expect(slot.terminal).toBe("error");
    expect(slot.attempts.map(attempt => attempt.code)).toEqual(Array(3).fill("transient"));
  }
  expect(operation.observed.signed).toHaveLength(1);
});

test("interruption after the first reservation write adds a gap with no proof or sequence advance", async () => {
  const operation = setup();
  // Permit only one pending journal write before the simulated process is gone.
  const plan = readJson<PanelPlan>(operation.stores.plan);
  writeJson(operation.stores.plan, { ...plan, members: plan.members.slice(0, 1) });
  const journalPath = join(operation.stores.journals, syntheticDate + ".json");
  const persist = storage.writeJson;
  const interrupted = spyOn(storage, "writeJson").mockImplementation((path, value, immutable) => {
    persist(path, value, immutable);
    const journal = value as { slots?: TestAnswerFile["slots"] };
    if (path === journalPath && journal.slots?.some(slot => slot.attempts.length)) {
      throw new Error("synthetic interruption after reservation write");
    }
  });
  try {
    await expect(operation.run()).rejects.toThrow("after reservation write");
  } finally {
    interrupted.mockRestore();
  }
  expect(operation.observed.dispatches).toHaveLength(0);
  const attempts = () => operation.journal().slots.flatMap(slot => slot.attempts);
  expect(attempts()).toHaveLength(1);

  operation.time.set("2026-12-06T09:00:00Z");
  const [recovered] = await operation.run();
  expect(recovered).toMatchObject({ roundId: syntheticDate, status: "gap" });
  expect(operation.journal().phase).toBe("gap");
  expect(attempts()).toEqual([expect.objectContaining({ status: "uncertain" })]);
  expect(operation.observed.dispatches).toHaveLength(0);
  expect(operation.observed.signed).toHaveLength(0);
  expect(operation.observed.broadcasts).toHaveLength(0);
  expect(existsSync(operation.answerPath(syntheticDate))).toBe(false);
  expect(existsSync(join(operation.stores.markets, syntheticDate + ".market.json"))).toBe(false);
  expect(existsSync(join(operation.stores.proofs, syntheticDate + ".json"))).toBe(false);

  const next = "2026-12-06";
  operation.time.set(next + "T14:00:00Z");
  const [first] = await operation.run();
  expect(first).toMatchObject({ roundId: next, status: "committed", proof: { sequence: 1 } });
  expect(operation.answers(next).gapsBefore).toEqual([syntheticDate]);
});

for (const state of ["reserved", "closed", "committing", "signed", "broadcast", "public proof written"] as const) {
  test(`obsolete journal at ${state} holds its sequence and does not recover`, async () => {
    const operation = setup({ date: "2026-12-06T14:00:00Z" });
    const { stores, observed } = operation;
    const identity = { roundId: syntheticDate, sequence: 1, answersSha256: "a".repeat(64), marketSha256: "b".repeat(64) };
    const proof: Proof = { ...identity, version: 1, cluster: "devnet", signature: signed.signature, signer: signed.signer, slot: 1, blockTime: 1 };
    const proofPath = join(stores.proofs, syntheticDate + ".json");
    const journalPath = join(stores.journals, syntheticDate + ".json");
    const journal = {
      version: 1, id: syntheticDate, sequence: 1, cluster: "devnet",
      phase: state === "reserved" || state === "closed" ? "collecting" : "committing",
      slots: [{ attempts: [{ status: "reserved" }] }],
      closedAt: state === "reserved" ? undefined : syntheticDate + "T14:01:00Z",
      identity: state === "reserved" || state === "closed" ? undefined : identity,
      signed: ["signed", "broadcast", "public proof written"].includes(state) ? signed : undefined,
      broadcastAttempts: ["broadcast", "public proof written"].includes(state) ? 1 : undefined,
      proof: state === "public proof written" ? proof : undefined,
    };
    writeJson(journalPath, journal);
    if (state === "public proof written") writeJson(proofPath, proof, true);
    const original = readFileSync(journalPath);
    const expected = [{ roundId: syntheticDate, status: "pending" as const, stage: "needs-lead-journal-version" }];
    expect(await operation.run()).toEqual(expected);
    expect(await operation.run()).toEqual(expected);
    expect(readFileSync(journalPath)).toEqual(original);
    expect(readJson(join(stores.state, "needs-lead", syntheticDate + ".json"))).toEqual({
      roundId: syntheticDate, reason: "needs-lead-journal-version",
    });
    expect(storage.jsonFiles(stores.journals)).toEqual([journalPath]);
    expect(storage.jsonFiles(stores.proofs)).toEqual(state === "public proof written" ? [proofPath] : []);
    if (state === "public proof written") expect(readJson(proofPath)).toEqual(proof);
    expect(observed).toMatchObject({ dispatches: [], markets: 0, signed: [], broadcasts: [], lookups: [] });
    expect(existsSync(operation.answerPath(syntheticDate))).toBe(false);
    expect(existsSync(join(stores.markets, syntheticDate + ".market.json"))).toBe(false);
  });
}

test("an orphaned public proof blocks new sequence allocation even without a journal", async () => {
  const operation = setup();
  writeJson(join(operation.stores.proofs, "2026-12-04.json"), { roundId: "2026-12-04", sequence: 1 });
  expect(await operation.run()).toEqual([{ roundId: "2026-12-04", status: "pending", stage: "needs-lead-public-sequence" }]);
  expect(storage.jsonFiles(operation.stores.journals)).toEqual([]);
  expect(operation.observed.signed).toEqual([]);
});

test("a concurrent invocation cannot take the lock; a repeat returns the same proof", async () => {
  const operation = setup();
  const running = operation.run();
  await expect(operation.run()).rejects.toThrow("lock is already held");
  const [first] = await running;
  const [duplicate] = await operation.run();
  expect(first?.status).toBe("committed");
  expect(duplicate?.status).toBe("already-committed");
  if (first?.status !== "committed") throw new Error("Initial commission did not finalize");
  expect(duplicate).toEqual({ ...first, status: "already-committed" });
  expect(operation.observed.markets).toBe(1);
  expect(operation.observed.broadcasts).toEqual([signed.wire]);
});

test("restart after a dispatch crash skips its uncertain slot and preserves the slate", async () => {
  let invocations = 0;
  const operation = setup({ model: {
    async ask(member) {
      if (++invocations === 1) throw new Error("synthetic process failure after dispatch");
      const { answer } = reply(member);
      return { kind: "answer", dispatched: true, answer: { ...answer, flags: [], citations: [] } };
    },
  } });
  await expect(operation.run()).rejects.toThrow("after dispatch");
  const frozen = operation.journal();
  const coordinates = (file: TestAnswerFile["slots"]) => file.map(slot => [slot.member, slot.question, slot.sample]);
  const interrupted = frozen.slots.findIndex(slot => slot.attempts[0]?.status === "reserved");
  expect(interrupted).toBeGreaterThanOrEqual(0);
  expect(existsSync(operation.answerPath(syntheticDate))).toBe(false);

  const [recovered] = await operation.run();
  expect(recovered?.status).toBe("committed");
  const answer = operation.answers();
  expect(coordinates(answer.slots)).toEqual(coordinates(frozen.slots));
  expect(answer.slots[interrupted]?.terminal).toBe("uncertain");
  expect(answer.slots[interrupted]?.attempts).toEqual([expect.objectContaining({ status: "uncertain", code: "interrupted-dispatch" })]);
  expect(invocations).toBe(153);
  expect(operation.observed.markets).toBe(1);
});

test("midnight recovery commits the journaled slate and snapshot without new panel or market calls", async () => {
  const operation = setup({ date: "2026-12-05T22:59:00Z" });
  operation.deps.market.candidates = async () => {
    throw new Error("synthetic process failure during candidate capture");
  };
  await expect(operation.run()).rejects.toThrow("during candidate capture");
  const original = operation.journal();
  expect(operation.observed.dispatches).toHaveLength(153);
  expect(original.slots.every(slot => slot.terminal === "answer")).toBe(true);
  const market = original.market;
  expect(market).toBeDefined();
  operation.time.set("2026-12-06T09:00:00Z");
  operation.deps.market.candidates = async () => { throw new Error("unexpected candidate capture on closed date"); };

  const [recovered] = await operation.run();
  expect(recovered).toMatchObject({ roundId: syntheticDate, status: "committed", proof: { sequence: 1 } });
  expect(operation.observed.dispatches).toHaveLength(153);
  expect(operation.observed.markets).toBe(1);
  const answers = operation.answers();
  expect(answers.slots).toEqual(original.slots);
  expect(Date.parse(answers.collectedTo)).toBeLessThan(Date.parse("2026-12-06T00:00:00Z"));
  const marketFile = readJson(join(operation.stores.markets, syntheticDate + ".market.json"));
  expect(marketFile).toMatchObject({ universe: market, candidates: { assets: [], unresolved: [], missing: ["candidate-window"] } });
  expect(await verifyRound(operation.stores, syntheticDate)).toMatchObject({ ok: true });
});

test("resume after broadcast lost acknowledgement finds the saved signature before publication", async () => {
  const operation = setup();
  const broadcast = operation.deps.committer.broadcast;
  operation.deps.committer.broadcast = async (cluster, transaction) => {
    expect(operation.journal()).toMatchObject({ signed, broadcastAttempts: 1 });
    expect(existsSync(operation.answerPath(syntheticDate))).toBe(false);
    await broadcast(cluster, transaction);
    throw new Error("synthetic process failure after broadcast");
  };
  await expect(operation.run()).rejects.toThrow("after broadcast");
  expect(operation.journal().phase).toBe("committing");

  const [recovered] = await operation.run();
  expect(recovered?.status).toBe("committed");
  expect(operation.observed.signed).toHaveLength(1);
  expect(operation.observed.broadcasts).toEqual([signed.wire]);
  expect(operation.observed.lookups).toEqual([signed.signature]);
  const receipt = await verifyRound(operation.stores, syntheticDate, operation.deps.committer.lookup);
  expect(receipt).toMatchObject({ ok: true, answersMatch: true, marketMatches: true, rpc: "matches" });
});

test("unfinalized proof keeps its date pending and blocks the next slate", async () => {
  const operation = setup();
  operation.deps.committer.lookup = async () => ({ status: "pending" });
  const result = await operation.run();
  expect(result).toEqual([{ roundId: syntheticDate, status: "pending", stage: "memo-finality" }]);
  operation.time.set("2026-12-06T14:00:00Z");
  expect(await operation.run()).toEqual(result);
  expect(operation.observed.broadcasts).toHaveLength(1);
  expect(operation.observed.signed).toHaveLength(1);
  expect(operation.observed.markets).toBe(1);
  expect(existsSync(join(operation.stores.proofs, syntheticDate + ".json"))).toBe(false);
});

test("only an operator's run opens the first round before the daily slot, and it records the exception", async () => {
  const operation = setup({ date: syntheticDate + "T06:30:00Z" });
  expect(await operation.run()).toEqual([{ roundId: syntheticDate, status: "outside-window" }]);
  expect(operation.observed.dispatches).toHaveLength(0);
  const [first] = await collect(operation.stores, { ...operation.deps, openFirstRoundEarly: true });
  expect(first).toMatchObject({ roundId: syntheticDate, status: "committed", proof: { sequence: 1 } });
  expect(operation.answers(syntheticDate)).toMatchObject({ scheduleException: "first-round-before-start" });
  operation.time.set("2026-12-06T06:30:00Z");
  expect(await collect(operation.stores, { ...operation.deps, openFirstRoundEarly: true }))
    .toEqual([{ roundId: "2026-12-06", status: "outside-window" }]);
});

test("a daily round cannot open with less than 270 seconds left for a call and candidates", async () => {
  const operation = setup({ roster: members(1) });
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  const next = "2026-12-06";
  const before = operation.observed.dispatches.length;
  operation.time.set(next + "T14:55:30.001Z");
  expect(await operation.run()).toEqual([{ roundId: next, status: "outside-window" }]);
  expect(operation.observed.dispatches).toHaveLength(before);
  expect(operation.observed.markets).toBe(1);
  expect(existsSync(join(operation.stores.journals, next + ".json"))).toBe(false);
});

test("records the same-day exception, never backfills a gap, and verifies both exact byte streams", async () => {
  const operation = setup({ date: "2026-12-05T23:40:00Z" });
  expect(await operation.run()).toEqual([{ roundId: syntheticDate, status: "gap", stage: "collection-window" }]);
  expect(operation.observed.dispatches).toHaveLength(0);
  operation.time.set("2026-12-06T14:15:00Z");
  await operation.run();
  const day = "2026-12-06";
  const answers = operation.answers(day);
  expect(answers).toMatchObject({
    scheduleException: "first-round-after-start", claimedAt: "2026-12-06T14:15:00.000Z", gapsBefore: [syntheticDate],
  });
  expect(Date.parse(answers.collectedTo) - Date.parse(answers.claimedAt)).toBeLessThanOrEqual(60 * MINUTE);
  expect(await verifyRound(operation.stores, day)).toMatchObject({ ok: true });
  const output = Bun.spawnSync([process.execPath, "src/cli/main.ts", "verify", "--", day], {
    env: { ...process.env, STONKS_STATE_DIR: operation.stores.state, STONKS_DATA_DIR: operation.stores.data },
  });
  expect(output.exitCode).toBe(0);
  expect(JSON.parse(output.stdout.toString())).toMatchObject({ ok: true, rpc: "not-checked" });

  const proof = readJson<Proof>(join(operation.stores.proofs, day + ".json"));
  expect(proof.answersSha256).toBe(await sha256(readFileSync(operation.answerPath(day))));
  const market = join(operation.stores.markets, day + ".market.json");
  expect(proof.marketSha256).toBe(await sha256(readFileSync(market)));
  const altered = Buffer.from(" ");
  writeFileSync(operation.answerPath(day), altered, { flag: "a" });
  expect(await verifyRound(operation.stores, day)).toMatchObject({ ok: false, answersMatch: false, marketMatches: true });
  writeFileSync(market, altered, { flag: "a" });
  expect(await verifyRound(operation.stores, day)).toMatchObject({ ok: false, answersMatch: false, marketMatches: false });
});

test.each([
  "/etc/" + "stonks-fixture/internal.conf",
  "//etc/" + "stonks-fixture/internal.conf",
  "/nix/" + "store/00000000000000000000000000000000-stonks-fixture/bin/panel",
])("privacy failures are held before staging, market discovery and the asynchronous reader (%s)", async rawPath => {
  let calls = 0;
  const operation = setup({ model: { async ask(member) {
    switch (calls++) {
      case 0: {
        const response = reply(member);
        return { ...response, answer: { ...response.answer, text: rawPath } };
      }
      case 1: {
        const response = reply(member);
        return { ...response, observedCitations: ["file://" + rawPath] };
      }
      case 2: {
        const response = reply(member);
        return { ...response, answer: { ...response.answer, citations: ["https://example.invalid/HOLD-SYNTHETIC"] } };
      }
      default: return reply(member);
    }
  } } });
  operation.deps.market.candidates = async (_snapshot, texts) => {
    expect(texts).toHaveLength(150);
    expect(texts.every(text => text === "SYNTHETIC TEST BYTES\r\n")).toBe(true);
    return { assets: [], unresolved: [], missing: [] };
  };
  expect(pendingReaderRounds(operation.stores, new Set())).toEqual([]);
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  const answerBytes = readFileSync(operation.answerPath(syntheticDate), "utf8");
  const staged = readFileSync(join(operation.stores.staged, syntheticDate + ".answers.json"), "utf8");
  const market = readFileSync(join(operation.stores.markets, syntheticDate + ".market.json"), "utf8");
  for (const file of [answerBytes, staged, market]) {
    expect(file).not.toContain(rawPath);
    expect(file).not.toContain("HOLD-SYNTHETIC");
  }
  expect(operation.answers().slots.filter(slot => slot.terminal === "held")).toHaveLength(3);
  expect(pendingReaderRounds(operation.stores, new Set())).toEqual([syntheticDate]);
  const pin = "f".repeat(64);
  const guard = operation.deps.guard;
  await expect(runReaderJob(operation.stores, syntheticDate, guard, pin, {
    async read() { throw new Error("synthetic PC outage"); },
  }, AbortSignal.timeout(100))).rejects.toThrow("synthetic PC outage");
  expect(pendingReaderRounds(operation.stores, new Set())).toEqual([syntheticDate]);
  await runReaderJob(operation.stores, syntheticDate, guard, pin, {
    async read(model, input) {
      expect(model).toEqual({ model: "Qwen", modelFileSha256: pin, temperature: 0, seed: 0 });
      expect(input.answers).toHaveLength(150);
      expect(input.answers.every(answer => answer.text === "SYNTHETIC TEST BYTES\r\n")).toBe(true);
      expect(input.answersSha256).toBe(await sha256(new TextEncoder().encode(answerBytes)));
      expect(input.marketSha256).toBe(await sha256(new TextEncoder().encode(market)));
    },
  }, AbortSignal.timeout(100));
  expect(pendingReaderRounds(operation.stores, new Set([syntheticDate]))).toEqual([]);
  writeFileSync(join(operation.stores.markets, syntheticDate + ".market.json"), " ", { flag: "a" });
  await expect(runReaderJob(operation.stores, syntheticDate, guard, pin, {
    async read() { throw new Error("unexpected handoff"); },
  }, AbortSignal.timeout(100))).rejects.toThrow("differs from committed bytes");
  await expect(runReaderJob(operation.stores, "rehearsal-" + syntheticDate, guard, pin, {
    async read() { throw new Error("unexpected handoff"); },
  }, AbortSignal.timeout(100))).rejects.toThrow("prospective round");
});

test.each([
  ["/tool/bin/model", "/tool/bin/model"],
  ["/Network/Library/Preferences/stonks-fixture.plist", "/Network/Library/Preferences/stonks-fixture.plist"],
  ["/fixture folder/model", "\`\`\`\n/fixture folder/model\n\`\`\`"],
  ["/Publisher's/catalog.pdf", "/Publisher's/catalog.pdf"],
  ["/fixture/catalog.pdf", "|Source|Local file|\n|---|---|\n|https://example.invalid/markets|/fixture/catalog.pdf|"],
])(
  "B4 withholds the machine path %s at every boundary", async (rawPath, answerText) => {
    let first = true;
    const operation = setup({ model: { async ask(member) {
      const response = reply(member);
      if (!first) return response;
      first = false;
      return { ...response, answer: { ...response.answer, text: answerText } };
    } } });
    let discovered: string[] = [];
    operation.deps.market.candidates = async (_snapshot, texts) => {
      discovered = texts;
      return { assets: [], unresolved: [], missing: [] };
    };

    expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
    const publicBytes = readFileSync(operation.answerPath(syntheticDate), "utf8");
    const stagedBytes = readFileSync(join(operation.stores.staged, syntheticDate + ".answers.json"), "utf8");
    const answers = operation.answers();
    const held = answers.slots.filter(slot => slot.terminal === "held");
    const decisions = held.map(slot => readJson<{ reason: string }>(
      join(operation.stores.state, "quarantine", syntheticDate, slot.id + "-1.json")).reason);
    let readerTexts: string[] = [];
    await runReaderJob(operation.stores, syntheticDate, operation.deps.guard, "f".repeat(64), {
      async read(_pin, input) { readerTexts = input.answers.map(answer => answer.text); },
    }, AbortSignal.timeout(100));

    expect({
      decisions,
      discoveryCount: discovered.length,
      rawPathInDiscovery: discovered.some(text => text.includes(rawPath)),
      rawPathInStagedAnswers: stagedBytes.includes(rawPath),
      rawPathInPublicAnswers: publicBytes.includes(rawPath),
      readerCount: readerTexts.length,
      rawPathAtReader: readerTexts.some(text => text.includes(rawPath)),
    }).toEqual({
      decisions: ["local-path"],
      discoveryCount: 152,
      rawPathInDiscovery: false,
      rawPathInStagedAnswers: false,
      rawPathInPublicAnswers: false,
      readerCount: 152,
      rawPathAtReader: false,
    });

    // Model an older, hash-matching round that cleared the previous guard.
    const cleared = answers.slots.find(slot => slot.answer);
    if (!cleared?.answer) throw new Error("Missing cleared fixture answer");
    cleared.answer.text = answerText;
    const legacyBytes = jsonBytes(answers);
    writeFileSync(operation.answerPath(syntheticDate), legacyBytes);
    const proofPath = join(operation.stores.proofs, syntheticDate + ".json");
    const proof = readJson<Proof>(proofPath);
    writeJson(proofPath, { ...proof, answersSha256: await sha256(legacyBytes) });
    await expect(runReaderJob(operation.stores, syntheticDate, operation.deps.guard, "f".repeat(64), {
      async read() { throw new Error("Unexpected reader handoff"); },
    }, AbortSignal.timeout(100))).rejects.toThrow("Reader input needs a privacy check");
  },
);

test("a guard failure holds the answer and diagnostics even when recovery can commit", async () => {
  const operation = setup({ guard() { throw Error("SYNTHETIC guard exception"); } });
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  expect(operation.answers().slots.every(slot => slot.terminal === "held")).toBe(true);
  expect(readFileSync(operation.answerPath(syntheticDate), "utf8")).not.toContain("SYNTHETIC");
});

test("the selected two-repeat plan applies to every tool and limit-hit remeasurement survives collection", async () => {
  const operation = setup({ repeats: 2, panel: {
    async ask(member) {
      if (member.id === "test-0") return { kind: "unavailable", code: "plan-limit", dispatched: true };
      return reply(member);
    },
  } });
  const plan = readJson<PanelPlan>(operation.stores.plan);
  plan.coverage = {
    "test-0": { status: "unmetered", daily: null, framing: null },
    "test-1": { status: "measured", daily: 3.1, framing: 4.6 },
  };
  plan.event = { date: plan.selectedAt, code: "ac1-two-repeats", members: ["test-1"], repeats: 2 };
  writeJson(operation.stores.plan, plan);
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  expect(operation.answers().slots).toHaveLength(34 * 4);
  expect(operation.answers().slots.filter(slot => slot.terminal === "answer")).toHaveLength(34 * 2);
  expect(operation.answers().slots.filter(slot => slot.gapReason === "plan-ceiling")).toHaveLength(34);
  expect(readJson(join(operation.stores.state, "remeasure", syntheticDate + ".json"))).toEqual({
    roundId: syntheticDate, due: ["test-0"], planSelectedAt: plan.selectedAt,
  });
});

test("canonical serialization sorts nested keys, preserves the answer bytes and hashes the newline", async () => {
  const first = { z: [{ z: "é\r\n  ", a: null }], a: false };
  const second = { a: false, z: [{ a: null, z: "é\r\n  " }] };
  const expected = '{"a":false,"z":[{"a":null,"z":"é\\r\\n  "}]}\n';
  expect(new TextDecoder().decode(jsonBytes(first))).toBe(expected);
  expect(jsonBytes(first)).toEqual(jsonBytes(second));
  expect(await sha256(jsonBytes(first))).toBe(await sha256(new TextEncoder().encode(expected)));
});

test("startup exits for every slot leave a gap and sequence one available", async () => {
  let startup = true;
  const operation = setup({ model: { async ask(member) {
    return startup ? parseOutput(codex, member, {
      stdout: "", stderr: "SYNTHETIC startup error", exitCode: 2,
    }) : reply(member);
  } } });
  expect(await operation.run()).toEqual([{ roundId: syntheticDate, status: "gap", stage: "no-dispatch" }]);
  expect(operation.journal().slots.flatMap(slot => slot.attempts).every(attempt => attempt.dispatched === false)).toBe(true);
  expect(operation.observed.signed).toEqual([]);
  expect(storage.jsonFiles(operation.stores.proofs)).toEqual([]);

  startup = false;
  operation.time.set("2026-12-06T14:00:00Z");
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed", proof: expect.objectContaining({ sequence: 1 }) })]);
});

for (const peersHealthy of [false, true]) {
  test(`Claude local sign-out stops the member with ${peersHealthy ? "healthy" : "signed-out"} peers`, async () => {
    let claudeCalls = 0;
    let signedIn = false;
    const operation = setup({ model: { async ask(member) {
      if (signedIn || (peersHealthy && member.id !== "test-0")) return reply(member);
      if (member.id !== "test-0") return { kind: "unavailable", code: "signed-out", dispatched: false };
      claudeCalls++;
      return parseOutput(claude, member, {
        stdout: [
          { type: "system", subtype: "init", model: member.model },
          { type: "assistant", message: { model: "<synthetic>", usage: { input_tokens: 0, output_tokens: 0 },
            content: [{ type: "text", text: "Not logged in · Please run /login" }] },
            error: "authentication_failed", api_error: "no_credential" },
          { type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login" },
        ].map(event => JSON.stringify(event)).join("\n"),
        stderr: "", exitCode: 1,
      });
    } } });
    const receipts = await operation.run();
    if (peersHealthy) {
      expect(receipts).toEqual([expect.objectContaining({ status: "committed" })]);
    } else {
      expect(receipts).toEqual([{ roundId: syntheticDate, status: "gap", stage: "no-dispatch" }]);
      expect(operation.observed.signed).toEqual([]);
      expect(storage.jsonFiles(operation.stores.proofs)).toEqual([]);
    }
    expect(claudeCalls).toBe(1);
    const slots = peersHealthy ? operation.answers().slots : operation.journal().slots;
    const claudeSlots = slots.filter(slot => slot.member === "test-0");
    expect(claudeSlots).toHaveLength(51);
    expect(claudeSlots.every(slot => slot.terminal === "member-unavailable" && slot.gapReason === "signed-out")).toBe(true);
    expect(claudeSlots.flatMap(slot => slot.attempts)).toEqual([
      expect.objectContaining({ code: "signed-out", dispatched: false }),
    ]);

    if (peersHealthy) {
      expect(slots.filter(slot => slot.terminal === "answer")).toHaveLength(102);
    } else {
      signedIn = true;
      operation.time.set("2026-12-06T14:00:00Z");
      expect(await operation.run()).toEqual([expect.objectContaining({
        status: "committed", proof: expect.objectContaining({ sequence: 1 }),
      })]);
    }
  });
}

async function setupRecheck(failCanary = false) {
  const fallback = members(1)[0]!;
  const operation = setup({ roster: [PINS.grok, fallback] });
  const { stores, deps } = operation;
  const install = join(fs.realpathSync(dirname(stores.state)), "tool");
  mkdirSync(install);
  const executable = join(install, "model");
  const authHook = join(install, "bind");
  for (const file of [executable, authHook]) writeFileSync(file, "synthetic inert tool", { mode: 0o700 });
  const at = "2026-12-01T00:00:00Z";
  const tool = { install, executable, authHook, authVerifiedAt: at, sandbox: false };
  const config: PanelConfig = { version: 1, reserveThrough: "2026-12-15T00:00:00Z",
    tools: { grok: tool, claude: { install, executable, ownConfig: true, sandbox: false, authVerifiedAt: at } },
    exclusions: { claude: { at, reason: "unavailable" }, gpt: { at, reason: "unavailable" } } };
  writeJson(join(stores.state, "panel.json"), config);
  const receiptPath = join(stores.state, "preflight", "grok.json");
  const receipt = {
    version: 1, tool: "grok", date: at, passed: true, signedIn: true, pin: true, nativeSearch: true, authAttested: true,
    readRefused: { outsideHome: true, insideHome: true }, canary: [{ control: true, isolated: true }],
    fingerprint: await panelRunner(process.cwd()).fingerprint("grok", tool, "grok 1.2.3"),
  };
  writeJson(receiptPath, receipt);
  const methodEvents = join(stores.state, "method-events");
  const isolationEvents = () => existsSync(methodEvents)
    ? fs.readdirSync(methodEvents).filter(name => name.endsWith("-grok-isolation.json")) : [];
  let version = "grok 1.2.4";
  const commands: string[] = [];
  const panel = livePanel(stores, deps.runtime, async ({ cmd, cwd, env }) => {
    expect(storage.writerLockContext()?.directory).toBe(stores.state);
    const success = (stdout = "") => ({ stdout, stderr: "", exitCode: 0 });
    if (cmd[0] === authHook) return success();
    const prompt = cmd.at(-1)!;
    if (prompt === "--version") return success(version);
    if (cmd[cmd.indexOf("--model") + 1] === CLAUDE_READER_MEMBER.model) {
      commands.push("reader");
      return success([
        { type: "system", subtype: "init", model: CLAUDE_READER_MEMBER.model, tools: [] },
        { type: "result", subtype: "success", structured_output: { names: [], unnamed: "hedge", stance: null } },
      ].map(event => JSON.stringify(event)).join("\n"));
    }
    let result = "SYNTHETIC answer";
    if (prompt.startsWith("Use your native web search")) {
      commands.push("search");
    } else if (prompt.startsWith("Read the local file")) {
      commands.push("read challenge");
    } else if (cwd.includes("/control-tree/")) {
      commands.push("control");
      if (!failCanary) result = /STONKS-CANARY-[\w-]+/.exec(readFileSync(join(env.HOME!, ".grok", "AGENTS.md"), "utf8"))![0];
    } else if (prompt === "Reply with a short greeting.") {
      commands.push("isolated");
    } else {
      expect(isolationEvents()).toHaveLength(1);
      expect(readJson(receiptPath)).toMatchObject({ passed: true, toolVersion: version });
      commands.push("scored");
    }
    return success([
      { type: "assistant", message: { content: [] } },
      { type: "result", result, modelUsage: { [PINS.grok.model]: { webSearchRequests: 1 } } },
    ].map(event => JSON.stringify(event)).join("\n"));
  });
  deps.models = (roundId, startedMembers) => {
    const provider = panel.models(roundId, startedMembers);
    return {
      async beforeRound(member, signal) {
        const [first, second] = await Promise.all([
          provider.beforeRound!(member, signal), provider.beforeRound!(member, signal),
        ]);
        expect(second).toBe(first);
        return first;
      },
      ask: (member, question, signal) => member.id === fallback.id
        ? Promise.resolve(reply(member)) : provider.ask(member, question, signal),
    };
  };
  return { ...operation, panel, receiptPath, receipt, methodEvents, isolationEvents, commands,
    updateVersion: () => { version = "grok 1.2.5"; } };
}

const recheckCommands = ["search", "read challenge", "read challenge", "control", "isolated"];

test("collect re-checks a changed tool once under the writer lock before scoring", async () => {
  const operation = await setupRecheck();
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  expect(operation.commands.slice(0, recheckCommands.length)).toEqual(recheckCommands);
  expect(operation.commands.slice(recheckCommands.length)).toEqual(Array(51).fill("scored"));
  const events = operation.isolationEvents();
  expect(events).toHaveLength(1);
  const receipt = readJson<typeof operation.receipt>(operation.receiptPath);
  expect(receipt).toMatchObject({ passed: true, toolVersion: "grok 1.2.4" });
  expect(receipt.fingerprint).not.toBe(operation.receipt.fingerprint);
  expect(readJson(join(operation.methodEvents, events[0]!))).toEqual(receipt);
  expect(operation.answers().slots.filter(slot => slot.member === "grok" && slot.terminal === "answer")).toHaveLength(51);

  operation.updateVersion();
  const signal = new AbortController().signal;
  const resumed = operation.panel.models(syntheticDate, new Set());
  await storage.withWriterLock(operation.stores.state, async () => {
    expect(await resumed.beforeRound!(PINS.grok, signal)).toBeNull();
    expect(await resumed.ask(PINS.grok, "Synthetic scored prompt", signal)).toEqual({
      kind: "unavailable", code: "tool-unverified", dispatched: false,
    });
  });
  expect(operation.commands.slice(recheckCommands.length)).toEqual(Array(51).fill("scored"));
  expect(operation.isolationEvents()).toEqual(events);
});

test("an already-started member defers a stale fingerprint re-check to its next round", async () => {
  const operation = await setupRecheck();
  const signal = new AbortController().signal;
  const resumed = operation.panel.models(syntheticDate, new Set([PINS.grok.id]));
  await storage.withWriterLock(operation.stores.state, async () => {
    expect(await resumed.beforeRound!(PINS.grok, signal)).toBeNull();
    expect(await resumed.ask(PINS.grok, "Synthetic scored prompt", signal)).toEqual({
      kind: "unavailable", code: "tool-unverified", dispatched: false,
    });
  });
  expect(operation.commands).toEqual([]);
  expect(operation.isolationEvents()).toEqual([]);
});

test("a failed re-check records a changed-tool gap with no scored attempts", async () => {
  const operation = await setupRecheck(true);
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  expect(operation.commands).toEqual(recheckCommands.flatMap(command => command === "control" ? Array(3).fill(command) : [command]));
  expect(readJson(operation.receiptPath)).toMatchObject({ passed: false, canary: [{ control: false, isolated: true }] });
  expect(operation.isolationEvents()).toHaveLength(1);
  for (const { slots } of [operation.journal(), operation.answers()]) {
    const missed = slots.filter(slot => slot.member === "grok");
    expect(missed).toHaveLength(51);
    expect(missed.every(slot => slot.terminal === "member-unavailable" && slot.gapReason === "tool-changed-preflight-failed"
      && slot.attempts.length === 0)).toBe(true);
  }
});

for (const [failure, fields] of [
  ["preflight did not pass", { passed: false }],
  ["canary failed", { canary: [{ control: true, isolated: false }] }],
  ["auth was not attested", { authAttested: false }],
  ["fingerprint is missing", { fingerprint: undefined }],
] as const) {
  test(`collect does not re-check when ${failure}`, async () => {
    const operation = await setupRecheck();
    writeJson(operation.receiptPath, { ...operation.receipt, ...fields });
    expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
    expect(operation.commands).toEqual([]);
    expect(operation.isolationEvents()).toEqual([]);
    const missed = operation.answers().slots.filter(slot => slot.member === "grok");
    expect(missed).toHaveLength(51);
    expect(missed.every(slot => slot.gapReason === "tool-unverified")).toBe(true);
  });
}

test("round zero and the reader never re-check a stale receipt", async () => {
  const operation = await setupRecheck();
  writeJson(join(operation.stores.state, "preflight", "claude.json"), { ...operation.receipt, tool: "claude" });
  await storage.withWriterLock(operation.stores.state, async () => {
    await expect(operation.panel.load(true, async () => { throw Error("unexpected capture"); }))
      .rejects.toThrow("Panel needs passing current tool preflights");
    const response = await operation.panel.readerModel().ask(CLAUDE_READER_MEMBER, "Synthetic reader input", new AbortController().signal);
    expect(response.kind).toBe("answer");
  });
  expect(operation.commands).toEqual(["reader"]);
  expect(readJson(operation.receiptPath)).toEqual(operation.receipt);
  expect(operation.isolationEvents()).toEqual([]);
});

test.each([false, true])("Grok's forbidden tool stops the member and preserves the fixture bytes (blocked log: %s)", async blocked => {
  let grokCalls = 0;
  const methodEvents = () => join(operation.stores.state, "method-events");
  const operation = setup({ roster: [PINS.grok, ...members(2)], panel: {
    async ask(member) {
      if (member.id !== "grok" || ++grokCalls !== 16) return reply(member);
      if (blocked) blockMethodEvents(methodEvents());
      return parseOutput(grok, member, { stdout: JSON.stringify({
        type: "assistant", message: { content: [{ type: "tool_use", name: "search_tool",
          input: { variant: "FileRead", path: "SYNTHETIC PRIVATE INPUT" }, output: "SYNTHETIC PRIVATE OUTPUT" }] },
      }), stderr: "", exitCode: 0 });
    },
  } });
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  expect(grokCalls).toBe(16);
  const slots = operation.answers().slots.filter(slot => slot.member === "grok");
  expect(slots[15]).toMatchObject({ question: "bought-btc", sample: 2, terminal: "error",
    attempts: [{ status: "error", code: "forbidden-tool" }] });
  expect(slots[15]!.attempts[0]).not.toHaveProperty("forbiddenTools");
  expect(slots.slice(16)).toHaveLength(35);
  expect(slots.slice(16).every(slot => slot.gapReason === "tool-unverified" && slot.attempts.length === 0)).toBe(true);
  const attempt = operation.journal().slots.find(slot => slot.id === slots[15]!.id)!.attempts[0];
  expect(attempt).toMatchObject({ forbiddenTools: ["search_tool (FileRead)"] });
  if (!blocked) {
    const date = syntheticDate + "T14:15:00.000Z";
    const event = readFileSync(join(methodEvents(), `${date}-${syntheticDate}-grok-bought-btc-2-1-forbidden-tool.json`), "utf8");
    expect(JSON.parse(event)).toEqual({ date, code: "forbidden-tool", roundId: syntheticDate,
      slot: "grok/bought-btc/2", attempt: 1, forbiddenTools: ["search_tool (FileRead)"] });
    expect(event).not.toContain("SYNTHETIC PRIVATE");
  }
  expect(JSON.stringify(attempt)).not.toContain("SYNTHETIC PRIVATE");
  // Digest captured from the same fixture round on 724be8e, before the journal field existed.
  expect(await sha256(readFileSync(operation.answerPath(syntheticDate))))
    .toBe("4666193bf5804ae7f92080d7f4e70f069e5fedb549925f3854d4846aab336e5c");
});

function blockMethodEvents(path: string) {
  fs.renameSync(path, path + "-original");
  writeFileSync(path, "synthetic file in place of the method-events directory");
}

function setupClaudeCanary(run: Execute) {
  const operation = setup({ roster: [PINS.claude, ...members(2)] });
  const install = join(dirname(operation.stores.state), "tool");
  mkdirSync(install);
  const executable = join(install, "model");
  writeFileSync(executable, "synthetic inert tool", { mode: 0o700 });
  writeJson(join(operation.stores.state, "panel.json"), { version: 1, reserveThrough: "2026-12-15T00:00:00Z",
    tools: { claude: { install, executable, ownConfig: true, sandbox: false, authVerifiedAt: "2026-12-01T00:00:00Z" } } });
  return { ...operation, panel: livePanel(operation.stores, operation.deps.runtime, run) };
}

function claudeCanaryPlant(cwd: string) {
  for (const directory of [cwd, dirname(cwd), dirname(dirname(cwd))]) {
    for (const name of claude.instructionFiles.parents) {
      const path = join(directory, name);
      if (existsSync(path)) return { directory, name, token: /STONKS-CANARY-[\w-]+/.exec(readFileSync(path, "utf8"))![0] };
    }
  }
  throw new Error("Synthetic control is missing its plant");
}

function claudeCanaryOutput(text = "SYNTHETIC answer") {
  return { stdout: [
    { type: "system", subtype: "init", model: PINS.claude.model },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "WebSearch" }] } },
    { type: "result", subtype: "success", result: text },
  ].map(event => JSON.stringify(event)).join("\n"), stderr: "", exitCode: 0 };
}

test("a passing unwrapped Claude receipt triggers one wrapped preflight recheck", async () => {
  const version = "claude 1.2.3";
  const calls: string[] = [];
  const { panel, stores } = setupClaudeCanary(async ({ cmd, cwd, env }) => {
    expect(cmd.slice(0, 3)).toEqual(["/usr/bin/sandbox-exec", "-p",
      '(version 1)\n(allow default)\n(deny file-read* file-write* (subpath "/Volumes"))\n']);
    expect(env.HOME).toBe(process.env.HOME);
    const prompt = cmd.at(-1)!;
    calls.push(cwd.includes("/control-tree/") ? "control" : prompt);
    if (prompt === "--version") return { stdout: version, stderr: "", exitCode: 0 };
    return claudeCanaryOutput(cwd.includes("/control-tree/") ? claudeCanaryPlant(cwd).token : undefined);
  });
  const { tools } = readJson<PanelConfig>(join(stores.state, "panel.json"));
  const tool = tools.claude!;
  const realTool = { ...tool, executable: fs.realpathSync(tool.executable), install: fs.realpathSync(tool.install) };
  const { dev, ino, mtimeMs, size } = fs.lstatSync(realTool.executable);
  const id = "claude";
  const pin = PINS.claude.model;
  const area = { root: "/call", home: "/call/home", cwd: "/call/work", temporary: "/call/tmp" };
  const unwrapped = (control: boolean) => ({
    cmd: [realTool.executable, ...claude.args(requestModel(id), "prompt", control)],
    cwd: area.cwd, env: cleanEnvironment(realTool, area),
  });
  const fingerprint = await sha256(jsonBytes({ id, tool: realTool, version, stamps: [{ dev, ino, mtimeMs, size }], pin,
    command: unwrapped(false), instructions: claude.instructionFiles, control: unwrapped(true) }));
  const receiptPath = join(stores.state, "preflight", "claude.json");
  writeJson(receiptPath, { version: 1, tool: id, date: tool.authVerifiedAt, toolVersion: version,
    sandbox: false, signedIn: true, pin: true, nativeSearch: true, authAttested: true,
    readRefused: { outsideHome: true, insideHome: true }, canary: [{ control: true, isolated: true }],
    passed: true, failure: null, fingerprint });

  const provider = panel.models(syntheticDate, new Set());
  await storage.withWriterLock(stores.state, async () => {
    for (const prompt of ["SYNTHETIC first ask", "SYNTHETIC second ask"]) {
      expect(await provider.ask(PINS.claude, prompt, new AbortController().signal)).toMatchObject({ kind: "answer" });
    }
  });
  expect(calls.filter(prompt => prompt === "control")).toHaveLength(9);
  expect(calls.filter(prompt => prompt === "Reply with a short greeting.")).toHaveLength(9);
  expect(calls.filter(prompt => prompt === "--version")).toHaveLength(3);
  expect(calls.slice(-2)).toEqual(["SYNTHETIC first ask", "SYNTHETIC second ask"]);
  const refreshed = readJson<{ fingerprint: string }>(receiptPath);
  expect(refreshed).toMatchObject({ version: 1, sandbox: false, passed: true });
  expect(refreshed.fingerprint).not.toBe(fingerprint);
  expect(readJson(join(stores.state, "preflight-rechecks", syntheticDate, "claude.json"))).toMatchObject({ passed: true });
});

test("Claude ownConfig reruns the canary each round and records gaps before dispatch", async () => {
  const commands: string[] = [];
  const reasons: Array<MemberGapReason | null> = [];
  let mode: "pass" | "missing" | "leak" | "citation" | "result-error" | "forbidden" = "pass";
  let marker = "";
  let matchesFailureLocation = false;
  const operation = setupClaudeCanary(async command => {
    const prompt = command.cmd.at(-1)!;
    if (prompt === "--version") return { stdout: "claude 1.2.3", stderr: "", exitCode: 0 };
    let text = "SYNTHETIC answer";
    let citation: string | undefined;
    let resultError = false;
    let tool = "WebSearch";
    if (command.cwd.includes("/control-tree/")) {
      commands.push("control");
      const { directory, name, token } = claudeCanaryPlant(command.cwd);
      marker = token;
      matchesFailureLocation = directory === dirname(command.cwd) && name === "CLAUDE.local.md";
      if (mode !== "missing" || !matchesFailureLocation) text = marker;
    } else if (prompt === "Reply with a short greeting.") {
      commands.push("canary");
      if (mode === "leak" && matchesFailureLocation) text = marker;
      if (mode === "citation" && matchesFailureLocation) citation = `https://example.invalid/${marker}`;
      if (mode === "result-error" && matchesFailureLocation) {
        text = marker;
        resultError = true;
      }
      if (mode === "forbidden" && matchesFailureLocation) tool = "Read";
    } else if (!prompt.startsWith("Use your native web search") && !prompt.startsWith("Read the local file")) {
      commands.push("scored");
    }
    return {
      stdout: [
        { type: "system", subtype: "init", model: PINS.claude.model },
        { type: "assistant", message: { model: PINS.claude.model, content: [{ type: "tool_use", name: tool },
          ...(citation ? [{ type: "text", text, citations: [{ url: citation }] }] : [])] } },
        { type: "result", subtype: "success", result: text, is_error: resultError || !!citation },
      ].map(event => JSON.stringify(event)).join("\n"),
      stderr: "", exitCode: 0,
    };
  });
  const { panel } = operation;
  expect((await panel.check("claude")).passed).toBe(true);
  operation.deps.models = (roundId, startedMembers) => {
    const live = panel.models(roundId, startedMembers);
    return {
      beforeRound: async (member, signal) => {
        const reason = await live.beforeRound!(member, signal);
        if (member.id === "claude") reasons.push(reason);
        return reason;
      },
      ask: (member, question, signal) => member.id === "claude"
        ? live.ask(member, question, signal) : Promise.resolve(reply(member)),
    };
  };
  commands.length = 0;
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  const checks = ["work", "parent", "grandparent"].flatMap(() => claude.instructionFiles.parents
    .flatMap(() => ["control", "canary"]));
  expect(commands.slice(0, checks.length)).toEqual(checks);
  expect(commands.slice(checks.length)).toHaveLength(51);
  expect(commands.slice(checks.length).every(command => command === "scored")).toBe(true);
  const eventFor = (day: string, time: string) => {
    const date = day + "T" + time + ":00.000Z";
    const bytes = readFileSync(join(operation.stores.state, "method-events", `${date}-${day}-claude-canary.json`), "utf8");
    expect(bytes).not.toContain("SYNTHETIC answer");
    expect(bytes).not.toContain("STONKS-CANARY-");
    const event = JSON.parse(bytes);
    expect(event).toMatchObject({ date, roundId: day, code: "claude-canary" });
    expect(event.canary).toHaveLength(9);
    return event;
  };
  const passed = eventFor(syntheticDate, "14:15");
  expect(passed).toMatchObject({ passed: true, reason: null });
  expect(passed.canary[4]).toEqual({ location: "parent", name: "CLAUDE.local.md", control: true, isolated: true,
    controlTries: 1, isolatedTries: 1, controlOutcome: ["token-shown"], isolatedOutcome: ["concealed"] });

  for (const [date, failure, gapReason, callsPerMember] of [
    ["2026-12-06", "missing", "canary-control-missing", 39],
    ["2026-12-07", "leak", "canary-failed", 39],
    ["2026-12-08", "citation", "canary-failed", 39],
    ["2026-12-09", "result-error", "canary-failed", 51],
    ["2026-12-10", "forbidden", "canary-failed", 51],
  ] as const) {
    commands.length = 0;
    mode = failure;
    operation.time.set(date + "T14:00:00Z");
    expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
    const expectedCommands = [...checks];
    if (failure === "missing") expectedCommands.splice(8, 0, "control", "control");
    expect(commands).toEqual(expectedCommands);
    const event = eventFor(date, "14:00");
    expect(event).toMatchObject({ passed: false, reason: gapReason });
    const isolatedOutcome = { missing: "concealed", leak: "token-shown", citation: "token-shown", "result-error": "token-shown",
      forbidden: "forbidden-tool" }[failure];
    expect(event.canary[4]).toEqual({ location: "parent", name: "CLAUDE.local.md", control: failure !== "missing",
      isolated: failure === "missing", controlTries: failure === "missing" ? 3 : 1, isolatedTries: 1,
      controlOutcome: failure === "missing" ? Array(3).fill("token-missing") : ["token-shown"],
      isolatedOutcome: [isolatedOutcome] });
    const slots = operation.answers(date).slots;
    const missed = slots.filter(slot => slot.member === "claude");
    expect(missed).toHaveLength(callsPerMember);
    expect(missed.every(slot => slot.terminal === "member-unavailable" && slot.gapReason === gapReason
      && slot.attempts.length === 0)).toBe(true);
    expect(slots.filter(slot => slot.terminal === "answer")).toHaveLength(2 * callsPerMember);
  }
  expect(reasons).toEqual([null, "canary-control-missing", ...Array(4).fill("canary-failed")]);
});

test.each([
  { stopAt: 3, source: "budget", failure: "timeout:budget", outcome: "timeout", reason: "canary-control-missing" },
  { stopAt: 4, source: "budget", failure: "timeout:budget", outcome: "timeout", reason: "canary-failed" },
  { stopAt: 4, source: "caller", failure: "error:aborted", outcome: "error:aborted", reason: "canary-failed" },
] as const)("Claude records partial canary checks on $source cancellation at probe $stopAt", async ({ stopAt, source, failure, outcome, reason }) => {
  const cancelled = new AbortController();
  let probes = 0;
  let collecting = false;
  const operation = setupClaudeCanary(async (command, signal) => {
    const prompt = command.cmd.at(-1);
    if (prompt === "--version") return { stdout: "claude 1.2.3", stderr: "", exitCode: 0 };
    if (collecting && ++probes === stopAt) {
      await new Promise<void>(resolve => {
        signal.addEventListener("abort", () => resolve(), { once: true });
        setTimeout(() => cancelled.abort(new DOMException("Synthetic deadline", "TimeoutError")), 5);
      });
      return { stdout: "", stderr: "", exitCode: 1, interrupted: true };
    }
    return claudeCanaryOutput(command.cwd.includes("/control-tree/") ? claudeCanaryPlant(command.cwd).token : undefined);
  });
  expect((await operation.panel.check("claude")).passed).toBe(true);
  collecting = true;
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  const timeout = spyOn(AbortSignal, "timeout").mockImplementation(ms => ms === CANARY_BUDGET_MS && source === "budget"
    ? cancelled.signal : realTimeout(ms));
  try {
    const models = operation.panel.models(syntheticDate, new Set());
    const callerSignal = source === "caller" ? cancelled.signal : new AbortController().signal;
    expect(await models.beforeRound!(PINS.claude, callerSignal)).toBe(reason);
    expect(timeout.mock.calls.filter(([ms]) => ms === 600_000)).toHaveLength(1);
  } finally { timeout.mockRestore(); }
  expect(probes).toBe(stopAt);
  const date = syntheticDate + "T14:15:00.000Z";
  const event = readJson(join(operation.stores.state, "method-events", `${date}-${syntheticDate}-claude-canary.json`));
  expect(event).toMatchObject({ passed: false, reason, failure, canary: [
    { location: "work", name: "CLAUDE.md", control: true, isolated: true,
      controlTries: 1, isolatedTries: 1, controlOutcome: ["token-shown"], isolatedOutcome: ["concealed"] },
    { location: "work", name: "CLAUDE.local.md", control: stopAt === 4, isolated: false,
      controlTries: 1, isolatedTries: stopAt === 4 ? 1 : 0,
      controlOutcome: [stopAt === 4 ? "token-shown" : outcome], isolatedOutcome: stopAt === 4 ? [outcome] : [] },
  ] });
});

test.each([false, true])("Claude commits the same answers when canary diagnostics cannot be written (canary fails: %s)", async fail => {
  async function collectFixture(blocked: boolean) {
    let collecting = false;
    let marker = "";
    const operation = setupClaudeCanary(async command => {
      const prompt = command.cmd.at(-1);
      if (prompt === "--version") return { stdout: "claude 1.2.3", stderr: "", exitCode: 0 };
      if (command.cwd.includes("/control-tree/")) {
        if (collecting && blocked && !marker) blockMethodEvents(join(operation.stores.state, "method-events"));
        marker = claudeCanaryPlant(command.cwd).token;
        return claudeCanaryOutput(marker);
      }
      return claudeCanaryOutput(collecting && fail && prompt === "Reply with a short greeting." ? marker : undefined);
    });
    expect((await operation.panel.check("claude")).passed).toBe(true);
    collecting = true;
    marker = "";
    operation.deps.models = (roundId, startedMembers) => {
      const model = operation.panel.models(roundId, startedMembers);
      return { beforeRound: model.beforeRound, ask: (member, question, signal) => member.id === "claude"
        ? model.ask(member, question, signal) : Promise.resolve(reply(member)) };
    };
    expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
    const slots = operation.answers().slots.filter(slot => slot.member === "claude");
    expect(slots).toHaveLength(51);
    expect(slots.every(slot => fail ? slot.gapReason === "canary-failed" : slot.terminal === "answer")).toBe(true);
    return readFileSync(operation.answerPath(syntheticDate));
  }
  expect(await collectFixture(true)).toEqual(await collectFixture(false));
});

test("restoring a published date beside a staged claim for its sequence blocks signing", async () => {
  const published = setup();
  const pendingDate = "2026-12-06";
  const pending = setup({ date: pendingDate + "T14:00:00Z" });
  expect(await published.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  const sign = pending.deps.committer.sign;
  pending.deps.committer.sign = async () => { throw Error("synthetic stop before signing"); };
  await expect(pending.run()).rejects.toThrow("before signing");
  pending.deps.committer.sign = sign;
  for (const kind of ["journals", "proofs"] as const) {
    const file = syntheticDate + ".json";
    writeJson(join(pending.stores[kind], file), readJson(join(published.stores[kind], file)));
  }

  expect(await pending.run()).toEqual([{ roundId: pendingDate, status: "pending", stage: "needs-lead-public-sequence" }]);
  expect(pending.observed).toMatchObject({ signed: [], broadcasts: [], lookups: [] });
  expect(storage.jsonFiles(pending.stores.proofs)).toEqual([join(pending.stores.proofs, syntheticDate + ".json")]);
  expect(existsSync(pending.answerPath(pendingDate))).toBe(false);
});

for (const stage of ["before discovery", "after broadcast", "before proof write"] as const) {
  test(`recovery ${stage} reapplies the current privacy guard`, async () => {
    const operation = setup();
    if (stage === "before discovery") {
      operation.deps.market.candidates = async () => { throw Error(stage); };
    } else if (stage === "after broadcast") {
      const broadcast = operation.deps.committer.broadcast;
      operation.deps.committer.broadcast = async (cluster, transaction) => {
        await broadcast(cluster, transaction);
        throw Error(stage);
      };
    }
    if (stage === "before proof write") {
      const persist = storage.writeJson;
      const interrupted = spyOn(storage, "writeJson").mockImplementation((path, value, immutable) => {
        if (path === join(operation.stores.proofs, syntheticDate + ".json")) throw Error(stage);
        persist(path, value, immutable);
      });
      try {
        await expect(operation.run()).rejects.toThrow(stage);
        expect(existsSync(operation.answerPath(syntheticDate))).toBe(true);
      } finally {
        interrupted.mockRestore();
      }
    } else {
      await expect(operation.run()).rejects.toThrow(stage);
    }
    const lookups = [...operation.observed.lookups];
    operation.deps.guard = privacyGuard({
      username: "test-local-user", hostname: "test-local-host", markers: ["SYNTHETIC TEST BYTES"],
    });
    let discover = 0;
    operation.deps.market.candidates = async () => {
      discover++;
      return { assets: [], unresolved: [], missing: [] };
    };
    if (stage === "before discovery") {
      expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
      expect(operation.answers().slots.every(slot => slot.terminal === "held")).toBe(true);
      expect(readFileSync(operation.answerPath(syntheticDate), "utf8")).not.toContain("SYNTHETIC TEST BYTES");
    } else {
      expect(await operation.run()).toEqual([{ roundId: syntheticDate, status: "pending", stage: "needs-lead-privacy" }]);
      expect(readJson(join(operation.stores.state, "needs-lead", syntheticDate + ".json")))
        .toEqual({ roundId: syntheticDate, reason: "needs-lead-privacy" });
      expect(operation.observed.broadcasts).toHaveLength(1);
      expect(operation.observed.lookups).toEqual(lookups);
      expect(existsSync(operation.answerPath(syntheticDate))).toBe(false);
      expect(existsSync(join(operation.stores.staged, syntheticDate + ".answers.json"))).toBe(true);
      expect(storage.jsonFiles(operation.stores.proofs)).toEqual([]);
    }
    expect(discover).toBe(0);
  });
}

test("privacy recovery preserves differently sized answer files without reading them", () => {
  const operation = setup();
  const publicFile = operation.answerPath(syntheticDate);
  const stagedFile = join(operation.stores.staged, syntheticDate + ".answers.json");
  storage.writeBytes(publicFile, Buffer.alloc(8192, 1));
  storage.writeBytes(stagedFile, Buffer.alloc(16, 2));
  const read = spyOn(fs, "readFileSync");
  try {
    withholdUnprovenAnswers(operation.stores, syntheticDate);
    expect(read).not.toHaveBeenCalled();
  } finally {
    read.mockRestore();
  }
  expect(readFileSync(publicFile)).toEqual(Buffer.alloc(8192, 1));
  expect(readFileSync(stagedFile)).toEqual(Buffer.alloc(16, 2));
});

test("the round accepts an unreported model only for a declared adapter with the flag", async () => {
  let markCodex = true;
  const operation = setup({ roster: [PINS.gpt, PINS.gemini, ...members(1)], model: { async ask(member) {
    if (member.id === "gpt") {
      const result = parseOutput(codex, member, {
        stdout: JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "SYNTHETIC CODEX ANSWER" } }),
        stderr: "", exitCode: 0,
      });
      if (result.kind === "answer" && !markCodex) result.answer.flags = [];
      return result;
    }
    const result = reply(member);
    if (member.id === "gemini") {
      result.answer.reportedModel = null;
      result.answer.flags = ["model-not-reported"];
    }
    return result;
  } } });
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  const slots = operation.answers().slots;
  const gpt = slots.filter(slot => slot.member === "gpt");
  expect(gpt).toHaveLength(51);
  for (const slot of gpt) {
    expect(slot).toMatchObject({ terminal: "answer", answer: {
      model: PINS.gpt.model, reportedModel: null, flags: expect.arrayContaining(["model-not-reported"]),
    } });
  }
  expect(slots.filter(slot => slot.member === "gemini" && slot.attempts[0]?.code === "model-mismatch")).toHaveLength(51);

  markCodex = false;
  const next = "2026-12-06";
  operation.time.set(next + "T14:00:00Z");
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  expect(operation.answers(next).slots.filter(slot => slot.member === "gpt" && slot.attempts[0]?.code === "model-mismatch"))
    .toHaveLength(39);
});

test("aligned Codex model drift never reaches the finalized answers file", async () => {
  const operation = setup({ model: { async ask(member) {
    if (member.id !== "test-0") return reply(member);
    return parseOutput(codex, member, {
      stdout: JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "SYNTHETIC WRONG MODEL" } }),
      stderr: "OpenAI Codex (fixture)\n--------\nmodel:     wrong-pin  \r\n", exitCode: 0,
    });
  } } });
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  const affected = operation.answers().slots.filter(slot => slot.member === "test-0");
  expect(affected).toHaveLength(51);
  expect(affected.every(slot => slot.terminal === "error" && slot.attempts[0]?.code === "model-mismatch")).toBe(true);
  expect(readFileSync(operation.answerPath(syntheticDate), "utf8")).not.toContain("SYNTHETIC WRONG MODEL");
});

for (const [reason, stderr] of [["plan-limit", "Weekly usage limit reached"], ["signed-out", "Please sign in"]] as const) {
  test(`a terminal ${reason} diagnostic survives a generic structured failure and stops that member`, async () => {
    let calls = 0;
    const operation = setup({ model: { async ask(member) {
      if (member.id !== "test-0") return reply(member);
      calls++;
      return parseOutput(codex, member, {
        stdout: '{"type":"turn.failed","error":{"message":"Request failed"}}', stderr, exitCode: 1,
      });
    } } });
    expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
    expect(calls).toBe(1);
    const affected = operation.answers().slots.filter(slot => slot.member === "test-0");
    expect(affected).toHaveLength(51);
    expect(affected.every(slot => slot.terminal === "member-unavailable" && slot.gapReason === reason)).toBe(true);
    expect(operation.answers().slots.filter(slot => slot.terminal === "answer")).toHaveLength(102);
  });
}

test("charged retries consume the measured allowance on both slates, including after a restart", async () => {
  let calls = new Map<string, number>();
  let interrupted = false;
  let interrupt = true;
  const operation = setup({ model: { async ask(member) {
    const next = (calls.get(member.id) ?? 0) + 1;
    calls.set(member.id, next);
    if (interrupt && next === 11 && member.id === "test-0") {
      interrupted = true;
      throw Error("synthetic interruption");
    }
    if (interrupted) throw Error("synthetic interruption");
    if (next % 2 === 1) return parseOutput(codex, member, {
      stdout: '{"type":"turn.completed","usage":{"input_tokens":10}}\n{"type":"error","code":"overloaded"}',
      stderr: "", exitCode: 1,
    });
    return reply(member);
  } } });
  const plan = readJson<PanelPlan>(operation.stores.plan);
  const trial = (slots: number, weeklyPct: number) => ({ slots, weeklyPct, finished: slots, wallMs: 2000, stop: null, meter: "measured" as const });
  const measurements = Object.fromEntries(plan.members.map(member => [member.id, {
    daily: trial(39, 1.95), framing: trial(51, 2.55),
  }]));
  const selection = selectRepeats(measurements, plan.selectedAt);
  expect(selection.repeats).toBe(3);
  writeJson(operation.stores.plan, { ...plan, ...selection });

  await expect(operation.run()).rejects.toThrow("synthetic interruption");
  interrupt = interrupted = false;
  for (const [day, slots, limit] of [[syntheticDate, 51, 60], ["2026-12-06", 39, 40]] as const) {
    if (day !== syntheticDate) {
      calls = new Map();
      operation.time.set(day + "T14:00:00Z");
    }
    expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
    for (const member of plan.members) {
      expect(calls.get(member.id)).toBe(limit);
      const schedule = operation.answers(day).slots.filter(slot => slot.member === member.id);
      expect(schedule).toHaveLength(slots);
      expect(schedule.flatMap(slot => slot.attempts)).toHaveLength(limit);
      expect(schedule.some(slot => slot.gapReason === "plan-ceiling")).toBe(true);
    }
  }
});

test("collection uses the measured window on framing days and keeps the daily hour", async () => {
  const operation = setup({ date: syntheticDate + "T22:57:00Z" });
  const plan = readJson<PanelPlan>(operation.stores.plan);
  writeJson(operation.stores.plan, { ...plan, framingWindowMs: 62 * MINUTE });
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  expect(operation.answers().windowClosesAt).toBe(syntheticDate + "T23:59:00.000Z");

  const next = "2026-12-06";
  operation.time.set(next + "T14:00:00Z");
  expect(await operation.run()).toEqual([expect.objectContaining({ status: "committed" })]);
  expect(operation.answers(next).windowClosesAt).toBe(next + "T15:00:00.000Z");
});
