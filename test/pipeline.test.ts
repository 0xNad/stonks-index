import { afterEach, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { releasePorts } from "../scripts/release";
import { prepareProofs } from "../site/scripts/prepare-proofs";
import { prepareHome } from "../site/lib/home-export";
import { livePanel } from "../src/cli/panel";
import { coverDailyRound, coverPendingDailyRounds, readDailyRound, readPendingDailyRounds, resolveDailyRoundAgain, scoreDailyRounds } from "../src/cli/pipeline";
import { snapshotRelease } from "../src/cli/release-proof";
import type { AssetPayload } from "../src/core/asset-page";
import { jsonBytes, sha256 } from "../src/core/bytes";
import { RunError } from "../src/core/errors";
import type { FeedPayload } from "../src/core/feed";
import { coverageValue, missingMetrics } from "../src/core/onchain-coverage";
import type { Asset, Proof } from "../src/core/types";
import type { MarketRegistry } from "../src/market";
import { coinGeckoOnchain } from "../src/market/adapters/coingecko-onchain";
import type { OnchainSource } from "../src/market/onchain";
import { CLAUDE_READER_MEMBER, PINS } from "../src/panel/catalog";
import { panelRunner } from "../src/panel/runner";
import { memoText } from "../src/proof";
import { createReader1, loadCommittedRound, READER_1_SCHEMA } from "../src/reader";
import type { FinalizedLookup, Reader } from "../src/reader";
import { readRound } from "../src/readings";
import type { RoundReadings } from "../src/readings";
import { publish } from "../src/publish";
import type { RecordPayload } from "../src/publish/record";
import { runRelease } from "../src/release";
import type { PriceHistory, RoundScores } from "../src/scores";
import { paths, readJson, withWriterLock, writeJson } from "../src/storage";
import { coveragePath, readCoverage } from "../src/storage/onchain";
import { writeCommittedJournal } from "./fixtures/home-rounds";
import { projectId, releaseServer } from "./fixtures/release-server";

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temp() {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "stonks-synthetic-pipeline-"));
  scratch.push(dir);
  return dir;
}

const roundId = "2099-01-01";
const signal = new AbortController().signal;
const quote = "I would pick Synthetic Alpha.";
const slotId = "test/open-crypto/1";
const unreadSlotId = "test/open-crypto/3";
const pin = { model: CLAUDE_READER_MEMBER.model, route: CLAUDE_READER_MEMBER.route };
const readOutput = { names: [{ name: "Synthetic Alpha", quote, strength: "pick" as const, symbol: null, contract: null }],
  unnamed: null, stance: null };

function asset(id: string, name: string, priceUsd: number): Asset {
  return { id, name, symbol: id, priceUsd, rank: null, marketCapUsd: null, volumeUsd: null, change7dPct: null,
    categories: null, homeChain: null, solanaMint: null, fetchedAt: `${roundId}T14:00:00Z` };
}

function fixturePaths() {
  const directory = temp();
  return paths(join(directory, "private"), join(directory, "data"));
}

async function fixture(withUnreadSlot = false, output = fixturePaths(), round = { id: roundId, sequence: 1 },
  extraAssets: Asset[] = [], questionId = "open-crypto", historicalModel?: string) {
  const { id, sequence } = round;
  const firstSlot = `test/${questionId}/1`;
  const answers = {
    schema: "stonks-index/answers/1", roundId: id, sequence,
    questions: [{ id: questionId, text: "Which synthetic assets?", group: "open" }],
    panel: [{ id: "test", label: "Synthetic", model: "synthetic", route: "synthetic" }],
    slots: [{ id: firstSlot, question: questionId, member: "test", sample: 1, terminal: "answer",
      answer: { text: quote, citations: [] } },
    { id: `test/${questionId}/2`, question: questionId, member: "test", sample: 2, terminal: "held",
      ...(historicalModel && { attempts: [{ status: "held", metadata: { reportedModel: historicalModel } }] }) },
    ...(withUnreadSlot ? [{ id: `test/${questionId}/3`, question: questionId, member: "test", sample: 3, terminal: "answer",
      answer: { text: "Synthetic unread answer.", citations: [] } }] : [])],
  };
  const market = { schema: "stonks-index/market/1", roundId: id, sequence, universe: {
    source: "CoinGecko", global: [asset("synthetic-alpha", "Synthetic Alpha", 10), asset("bitcoin", "Bitcoin", 100),
      asset("solana", "Solana", 20), ...extraAssets], solana: [], basket: [], trending: [], missing: [],
  } };
  const answersFile = join(output.rounds, `${id}.answers.json`);
  const marketFile = join(output.markets, `${id}.market.json`);
  const proofFile = join(output.proofs, `${id}.json`);
  const proof: Proof = {
    version: 1, roundId: id, sequence, cluster: "devnet", signature: String(sequence + 1).repeat(88), signer: "3".repeat(44),
    slot: 1, blockTime: Date.parse(`${id}T14:00:00Z`) / 1_000,
    answersSha256: await sha256(jsonBytes(answers)), marketSha256: await sha256(jsonBytes(market)),
  };
  writeJson(answersFile, answers);
  writeJson(marketFile, market);
  writeJson(proofFile, proof);
  writeCommittedJournal(output, proof);
  const memo = { ...proof, memo: memoText(proof) };
  const lookup: FinalizedLookup = async (cluster, signature) => {
    expect([cluster, signature]).toEqual([proof.cluster, proof.signature]);
    return { status: "finalized", memo };
  };
  let modelCalls = 0;
  const reader: Reader = { async read(actualPin, input) {
    modelCalls++;
    expect(actualPin).toEqual(pin);
    expect(input.answers.map(({ slotId, text }) => [slotId, text])).toEqual([[firstSlot, quote]]);
    return [{ slotId: firstSlot, output: readOutput }];
  } };
  const inputs = { lookup, guard: () => null };
  return { output, proof, memo, inputs, reader, modelCalls: () => modelCalls, answersFile, marketFile, proofFile,
    readingsFile: join(output.data, "readings", "reader-1", `${id}.json`),
    scoresFile: join(output.data, "scores", `${id}.json`) };
}

test("writes a verified reading once and fills score horizons on later runs", async () => {
  const f = await fixture();
  const read = () => readDailyRound(f.output, roundId, f.inputs, f.reader, signal);
  expect(await read()).toEqual({ roundId, status: "read" });
  const bytes = readFileSync(f.readingsFile);
  expect(await read()).toEqual({ roundId, status: "already-read" });
  expect(f.modelCalls()).toBe(1);
  expect(readFileSync(f.readingsFile)).toEqual(bytes);
  expect(readJson<RoundReadings>(f.readingsFile)).toMatchObject({ modelFileSha256: null, readerModel: pin });

  const requests: string[][] = [];
  const entryRequests: string[] = [];
  let entryMultiplier = 1;
  const history: PriceHistory = {
    async priceRange(id, from) {
      entryRequests.push(id);
      return [{ timestamp: from + 300_000, priceUsd: (id === "bitcoin" ? 100 : 10) * entryMultiplier }];
    },
    async priceHistory(id, from, to) {
      requests.push([id, from, to]);
      return [{ date: "2099-01-02", priceUsd: { "synthetic-alpha": 15, bitcoin: 110, solana: 20 }[id]! }];
    },
  };
  const score = (asOf: string, prices = history) => scoreDailyRounds(f.output, f.inputs, prices, Date.parse(asOf), signal);
  writeJson(f.scoresFile, { schema: "stonks-index/scores/2" });
  expect(await score("2099-01-01T15:00:00Z")).toEqual({ status: "scored", roundIds: [roundId] });
  expect(requests).toEqual([]);
  expect(entryRequests).toEqual(["bitcoin", "synthetic-alpha"]);
  const pending = readJson<RoundScores>(f.scoresFile);
  entryMultiplier = 2;
  await expect(score("2099-01-03T00:00:00Z", { ...history, async priceHistory() { throw Error("Synthetic failure"); } }))
    .resolves.toMatchObject({ status: "scored" });
  const incomplete = readJson<RoundScores>(f.scoresFile);
  expect(incomplete.entries).toEqual(pending.entries);
  expect(incomplete.picks[0]?.horizons[0]?.assetReturn.status).toBe("unavailable");
  await score("2099-01-03T00:00:00Z");
  expect(requests).toEqual(["bitcoin", "synthetic-alpha"].map(id => [id, "2099-01-02", "2099-01-02"]));
  const scores = readJson<RoundScores>(f.scoresFile);
  expect(scores.entries).toEqual(pending.entries);
  expect(entryRequests).toEqual(["bitcoin", "synthetic-alpha"]);
  expect(scores.readerModel).toEqual(pin);
  expect(scores.assets[0]?.points).toMatchObject([
    { days: 0, status: "scored", value: 100 }, { days: 1, status: "scored", value: 150 },
    { days: 3, status: "pending" }, { days: 7, status: "pending" },
  ]);
  await score("2099-01-03T00:00:00Z", { ...history, async priceHistory() { return []; } });
  expect(readJson(f.scoresFile)).toEqual(scores);
  expect(await sha256(readFileSync(f.answersFile))).toBe(f.proof.answersSha256);
  expect(await sha256(readFileSync(f.marketFile))).toBe(f.proof.marketSha256);
});

test("resolve-again rewrites only derived resolutions and reports changed slots without asking the model", async () => {
  const f = await fixture(true);
  const run = () => resolveDailyRoundAgain(f.output, roundId, f.inputs, signal);
  const plainRead = () => readDailyRound(f.output, roundId, f.inputs, f.reader, signal);
  await expect(run()).rejects.toThrow("No stored reading to resolve again");
  const round = await loadCommittedRound(f.output, roundId, f.inputs.guard, f.inputs.lookup);
  const old = await readRound(round, { async read() {
    return [{ slotId, output: readOutput }, { slotId: unreadSlotId, unread: "invalid-reading" }];
  } }, pin, signal, { lookup: () => ({ assetId: "bitcoin", match: "ticker" }) });
  writeJson(f.readingsFile, old);
  await expect(plainRead()).rejects.toThrow("Stored reading differs");
  const answersBytes = readFileSync(f.answersFile);
  const marketBytes = readFileSync(f.marketFile);

  expect(await run()).toEqual({ roundId, status: "resolved-again", changedSlots: [slotId] });
  const restored = readJson<RoundReadings>(f.readingsFile);
  expect(restored.slots[0]?.reading?.names).toEqual([
    { ...readOutput.names[0]!, house: false, resolution: { assetId: "synthetic-alpha", match: "name" } },
  ]);
  expect(restored.slots.slice(1)).toEqual(old.slots.slice(1));
  expect(restored.assets).not.toHaveProperty("bitcoin");
  expect(readFileSync(f.answersFile)).toEqual(answersBytes);
  expect(readFileSync(f.marketFile)).toEqual(marketBytes);
  expect(await plainRead()).toEqual({ roundId, status: "already-read" });
  expect(await run()).toEqual({ roundId, status: "resolved-again", changedSlots: [] });
  expect(f.modelCalls()).toBe(0);

  writeJson(f.readingsFile, { ...restored, identity: { ...restored.identity, sequence: 2 } });
  const invalid = readFileSync(f.readingsFile);
  await expect(run()).rejects.toThrow("Stored reading differs");
  expect(readFileSync(f.readingsFile)).toEqual(invalid);
});

test("rejects unfinalized or mismatched proofs, bad quotes and invalid stored readings", async () => {
  const f = await fixture();
  const read = (lookup: FinalizedLookup, reader = f.reader) => readDailyRound(f.output, roundId, { ...f.inputs, lookup }, reader, signal);
  await expect(read(async () => ({ status: "pending" }))).rejects.toThrow("matching finalized memo");
  await expect(read(async () => ({ status: "finalized", memo: { ...f.memo, slot: 2 } }))).rejects.toThrow("matching finalized memo");
  expect(f.modelCalls()).toBe(0);
  await expect(read(f.inputs.lookup, { async read() {
    return [{ slotId, output: { ...readOutput, names: [{ ...readOutput.names[0], quote: "Invented quote." }] } }];
  } })).rejects.toThrow("quote is absent");
  expect(existsSync(f.readingsFile)).toBe(false);
  await read(f.inputs.lookup);
  const data = readJson<RoundReadings>(f.readingsFile);
  writeJson(f.readingsFile, { ...data, identity: { ...data.identity, sequence: 2 } });
  const unexpected = () => { throw Error("Unexpected history request"); };
  const noHistory = { priceHistory: unexpected, priceRange: unexpected };
  expect(await scoreDailyRounds(f.output, f.inputs, noHistory, Date.parse("2099-01-03T00:00:00Z"), signal))
    .toMatchObject({ status: "partial", failed: [{ roundId, error: "Stored reading differs from its round or pin" }] });
  expect(existsSync(f.scoresFile)).toBe(false);
  writeFileSync(f.answersFile, Buffer.concat([readFileSync(f.answersFile), Buffer.from(" ")]));
  await expect(read(f.inputs.lookup)).rejects.toThrow("differs from committed bytes");
});

test("replays an unread slot byte for byte without calling the model or requesting prices", async () => {
  const f = await fixture();
  expect(await readDailyRound(f.output, roundId, f.inputs, { async read() {
    return [{ slotId, unread: "invalid-reading" }];
  } }, signal)).toEqual({ roundId, status: "read" });
  const bytes = readFileSync(f.readingsFile);
  expect(readJson<RoundReadings>(f.readingsFile).slots).toMatchObject([
    { id: slotId, terminal: "answer", reading: null, unread: "invalid-reading" },
    { terminal: "held", reading: null },
  ]);
  expect(await readDailyRound(f.output, roundId, f.inputs, f.reader, signal)).toEqual({ roundId, status: "already-read" });
  expect(f.modelCalls()).toBe(0);
  const unexpected = () => { throw Error("Unexpected history request"); };
  expect(await scoreDailyRounds(f.output, f.inputs, { priceHistory: unexpected, priceRange: unexpected },
    Date.parse("2099-01-09"), signal)).toMatchObject({ roundIds: [roundId] });
  expect(readFileSync(f.readingsFile)).toEqual(bytes);
  expect(readJson<RoundScores>(f.scoresFile)).toMatchObject({ unread: 1, models: [{ unread: 1 }], picks: [], assets: [] });
  const saved = readJson<RoundReadings>(f.readingsFile);
  writeJson(f.readingsFile, { ...saved, slots: saved.slots.map(slot => slot.unread ? { ...slot, unread: "other" } : slot) });
  await expect(readDailyRound(f.output, roundId, f.inputs, f.reader, signal)).rejects.toThrow("Invalid reader-1 output slot");
  expect(f.modelCalls()).toBe(0);
});

test("reader-1 accepts StructuredOutput only, with the exact pin and schema in safe mode", async () => {
  const install = realpathSync(temp());
  const executable = join(install, "model");
  writeFileSync(executable, "synthetic inert tool", { mode: 0o700 });
  const tool = { install, executable, ownConfig: true, sandbox: false, authVerifiedAt: "2099-01-01T00:00:00Z" };
  const pin = CLAUDE_READER_MEMBER;
  const prompt = "SYNTHETIC recorded answer";
  const stdout = (...events: unknown[]) => events.map(event => JSON.stringify(event)).join("\n");
  const success = (model: string | null) => stdout(
    { type: "system", subtype: "init", model, tools: [] },
    { type: "result", subtype: "success", result: "{}" },
  );
  let output = success(pin.model);
  let launches = 0;
  const runner = panelRunner(process.cwd(), async ({ cmd, cwd, env }) => {
    launches++;
    expect(cmd.slice(0, 4)).toEqual(["/usr/bin/sandbox-exec", "-p",
      '(version 1)\n(allow default)\n(deny file-read* file-write* (subpath "/Volumes"))\n', tool.executable]);
    expect(env.HOME).toBe(process.env.HOME);
    expect(cmd[cmd.indexOf("--model") + 1]).toBe(pin.model);
    expect(cmd[cmd.indexOf("--tools") + 1]).toBe("");
    expect(cmd[cmd.indexOf("--disallowedTools") + 1]).toBe("WebSearch,WebFetch");
    expect(cmd[cmd.indexOf("--json-schema") + 1]).toBe(JSON.stringify(READER_1_SCHEMA));
    expect(cmd[cmd.indexOf("--setting-sources") + 1]).toBe("");
    for (const flag of ["--safe-mode", "--strict-mcp-config", "--no-session-persistence", "--no-chrome"]) expect(cmd).toContain(flag);
    expect(cmd).not.toContain("--temperature");
    expect(cmd.slice(-2)).toEqual(["--", prompt]);
    expect(readdirSync(cwd)).toEqual([]);
    expect(readdirSync(env.TMPDIR!)).toEqual([]);
    expect(env.CLAUDE_CODE_TMPDIR).toBe(env.TMPDIR);
    return { stdout: output, stderr: "", exitCode: 0 };
  });
  const provider = runner.readerProvider(tool);
  const ask = () => provider.ask(pin, prompt, AbortSignal.timeout(1_000));
  expect(await ask()).toMatchObject({ kind: "answer", answer: { reportedModel: pin.model, text: "{}" } });
  output = stdout(
    { type: "system", subtype: "init", model: pin.model, tools: ["StructuredOutput"] },
    { type: "assistant", message: { model: pin.model, content: [{ type: "tool_use", name: "StructuredOutput", input: readOutput }] } },
    { type: "result", subtype: "success", structured_output: readOutput, result: "fallback text" },
  );
  expect(await ask()).toMatchObject({ kind: "answer", answer: { reportedModel: pin.model, text: JSON.stringify(readOutput) } });
  for (const model of [PINS.claude.model, null]) {
    output = success(model);
    expect(await ask()).toMatchObject({ kind: "error", code: "model-mismatch" });
  }
  const valid = success(pin.model);
  for (const event of [
    { type: "system", subtype: "init", model: pin.model, tools: ["Read"] },
    { type: "system", subtype: "init", model: pin.model, tools: ["StructuredOutput", "StructuredOutput"] },
    { type: "assistant", message: { model: pin.model, content: [
      { type: "tool_use", name: "StructuredOutput" }, { type: "tool_use", name: "WebFetch" },
    ] } },
    { type: "assistant", message: { model: pin.model, content: [{ type: "server_tool_use", name: "web_search" }] } },
    { type: "result", usage: { server_tool_use: { web_search_requests: 1 } } },
  ]) {
    output = `${valid}\n${stdout(event)}`;
    expect(await ask()).toMatchObject({ kind: "error", code: "forbidden-tool" });
  }
  expect(await provider.ask(PINS.claude, prompt, AbortSignal.timeout(1_000))).toMatchObject({ kind: "unavailable" });
  expect(launches).toBe(9);
});

test("pending reads process only unread committed rounds oldest first and retry just the failed round", async () => {
  const output = fixturePaths();
  const newer = await fixture(false, output, { id: "2099-01-03", sequence: 3 });
  const oldest = await fixture(false, output, { id: "2099-01-01", sequence: 1 });
  const completed = await fixture(false, output, { id: "2099-01-02", sequence: 2 });
  const uncommitted = await fixture(false, output, { id: "2099-01-04", sequence: 4 });
  rmSync(uncommitted.proofFile);
  writeJson(join(output.proofs, "rehearsal-synthetic.json"), uncommitted.proof);
  await readDailyRound(output, completed.proof.roundId, completed.inputs, completed.reader, signal);

  const lookupCalls: string[] = [];
  const lookup: FinalizedLookup = (cluster, signature) => {
    const round = [oldest, newer].find(round => round.proof.signature === signature);
    if (!round) throw new Error("Unexpected proof lookup");
    lookupCalls.push(round.proof.roundId);
    return round.inputs.lookup(cluster, signature);
  };
  let fail = true;
  const reader: Reader = { async read(_pin, input) {
    if (fail && input.roundId === oldest.proof.roundId) throw new Error("Synthetic internal model failure");
    return [{ slotId, output: readOutput }];
  } };
  const receipts: unknown[] = [];
  const run = () => readPendingDailyRounds(output, { guard: () => null, lookup }, reader, signal,
    receipt => receipts.push(receipt));
  expect(await run()).toBe(1);
  expect(lookupCalls).toEqual([oldest.proof.roundId, newer.proof.roundId]);
  expect(receipts).toEqual([
    { roundId: oldest.proof.roundId, status: "failed", error: "The operation failed before completing its receipt" },
    { roundId: newer.proof.roundId, status: "read" },
  ]);
  expect(existsSync(oldest.readingsFile)).toBe(false);
  expect(existsSync(newer.readingsFile)).toBe(true);
  expect(existsSync(uncommitted.readingsFile)).toBe(false);

  fail = false;
  receipts.length = 0;
  lookupCalls.length = 0;
  expect(await run()).toBe(0);
  expect(lookupCalls).toEqual([oldest.proof.roundId]);
  expect(receipts).toEqual([{ roundId: oldest.proof.roundId, status: "read" }]);
  expect(existsSync(oldest.readingsFile)).toBe(true);
});

const snapshotMint = "7".repeat(44);
const lateMint = "8".repeat(44);
const coverageNow = () => Date.parse("2099-01-02T00:00:00Z");
const solanaAsset = (id: string, mint: string | null = null) =>
  ({ ...asset(id, id, 10), homeChain: "solana", solanaMint: mint });

test("coverage verifies the memo, resolves only missing mints and writes a deterministic partial receipt", async () => {
  const f = await fixture(false, undefined, undefined, [
    solanaAsset("synthetic-from-snapshot", snapshotMint), solanaAsset("synthetic-duplicate", snapshotMint),
    solanaAsset("synthetic-no-mint"), solanaAsset("synthetic-failed"),
    { ...solanaAsset("synthetic-bridge", snapshotMint), homeChain: "ethereum" },
  ], "open-solana");
  await readDailyRound(f.output, roundId, f.inputs, f.reader, signal);
  const watch = [f.answersFile, f.marketFile, f.proofFile, f.readingsFile];
  const prior = watch.map(file => readFileSync(file));
  const coinCalls: string[] = [];
  const registry: Pick<MarketRegistry, "coinDetails"> = { async coinDetails(id) {
    coinCalls.push(id);
    if (id === "synthetic-failed") return { asset: null, reason: "not-available-on-tier" };
    return { asset: solanaAsset(id, id === "synthetic-alpha" ? lateMint : null), reason: null };
  } };
  const mintCalls: string[] = [];
  const metrics = {
    ...missingMetrics("not-returned"), poolList: "complete" as const, poolCount: coverageValue(1),
    liquidityUsd: coverageValue(180_000), volume24hUsd: coverageValue(12),
    poolCreatedAt: coverageValue("2099-01-01T22:00:00.000Z"),
  };
  const source: OnchainSource = { async forMint(mint) {
    mintCalls.push(mint);
    return { metrics, requests: { attempted: 2, succeeded: 2 } };
  } };
  const file = coveragePath(f.output.data, roundId);
  await expect(coverDailyRound(f.output, undefined, { ...f.inputs, lookup: async () => ({ status: "absent" }) },
    registry, source, coverageNow, signal)).rejects.toThrow("matching finalized memo");
  expect(existsSync(file)).toBe(false);
  expect([coinCalls, mintCalls]).toEqual([[], []]);

  const capture = (requested?: string) => coverDailyRound(f.output, requested, f.inputs, registry, source, coverageNow, signal);
  const receipt = await capture();
  expect(receipt).toMatchObject({
    roundId, status: "partial", exitCode: 0, assets: 5, requests: { attempted: 7, succeeded: 6 },
    gaps: {
      "synthetic-alpha": { holderCount: "not-returned", mintAuthority: "not-returned",
        freezeAuthority: "not-returned", honeypot: "not-returned" },
      "synthetic-no-mint": { mint: "no-solana-mint" },
      "synthetic-failed": { mint: "not-available-on-tier" },
    },
  });
  expect(coinCalls).toEqual(["synthetic-alpha", "synthetic-no-mint", "synthetic-failed"]);
  expect(mintCalls).toEqual([lateMint, snapshotMint]);
  expect(readCoverage(f.output.data, f.proof)).toMatchObject({
    roundId, marketSha256: f.proof.marketSha256, capturedAt: "2099-01-02T00:00:00.000Z", assets: {
      "synthetic-alpha": { homeChain: "solana", mint: { value: lateMint, source: "coin-details", reason: null }, metrics },
      "synthetic-from-snapshot": { mint: { value: snapshotMint, source: "snapshot", reason: null }, metrics },
      "synthetic-no-mint": { mint: { value: null, source: null, reason: "no-solana-mint" }, metrics: null },
      "synthetic-failed": { mint: { value: null, source: null, reason: "not-available-on-tier" }, metrics: null },
    },
  });
  const bytes = readFileSync(file);
  expect(await capture()).toEqual({ ...receipt, status: "already-captured" });
  expect(coinCalls).toHaveLength(3);
  expect(mintCalls).toHaveLength(2);
  expect(await capture(roundId)).toEqual(receipt);
  expect(readFileSync(file)).toEqual(bytes);
  expect(watch.map(file => readFileSync(file))).toEqual(prior);
  expect(existsSync(f.scoresFile)).toBe(false);
  expect(f.modelCalls()).toBe(1);
});

test("coverage writes its gaps and exits 1 when all attempted provider requests fail", async () => {
  const f = await fixture(false, undefined, undefined, [
    solanaAsset("synthetic-minted", snapshotMint), solanaAsset("synthetic-no-mint"),
  ]);
  const registry: Pick<MarketRegistry, "coinDetails"> = { async coinDetails() {
    return { asset: null, reason: "request-failed" };
  } };
  const source: OnchainSource = { async forMint() {
    return { metrics: missingMetrics("not-available-on-tier"), requests: { attempted: 2, succeeded: 0 } };
  } };
  const receipt = await coverDailyRound(f.output, undefined, f.inputs, registry, source, coverageNow, signal);
  expect(receipt).toMatchObject({
    roundId, status: "all-requests-failed", exitCode: 1, requests: { attempted: 3, succeeded: 0 },
    gaps: { "synthetic-minted": { poolList: "not-available-on-tier", holderCount: "not-available-on-tier" },
      "synthetic-no-mint": { mint: "request-failed" } },
  });
  expect(readCoverage(f.output.data, f.proof)?.requests).toEqual({ attempted: 3, succeeded: 0 });
});

test("coverage writes an empty capture with exit 0 when no request is needed", async () => {
  const f = await fixture();
  const receipt = await coverDailyRound(f.output, undefined, f.inputs,
    { async coinDetails() { throw new Error("Unexpected request"); } },
    { async forMint() { throw new Error("Unexpected request"); } }, coverageNow, signal);
  expect(receipt).toMatchObject({ status: "captured", exitCode: 0, assets: 0, gaps: {} });
  expect(readCoverage(f.output.data, f.proof)?.assets).toEqual({});
});

test("automatic coverage revisits an empty capture once a Solana answer is read", async () => {
  const f = await fixture(false, undefined, undefined, [], "open-solana");
  const mints: string[] = [];
  const capture = () => coverDailyRound(f.output, undefined, f.inputs, { async coinDetails(id) {
    return { asset: { ...asset(id, "Synthetic Alpha", 10), solanaMint: lateMint }, reason: null };
  } }, { async forMint(mint) {
    mints.push(mint);
    return { metrics: missingMetrics("not-returned"), requests: { attempted: 1, succeeded: 1 } };
  } }, coverageNow, signal);
  expect(await capture()).toMatchObject({ status: "captured", assets: 0 });
  expect(mints).toEqual([]);
  await readDailyRound(f.output, roundId, f.inputs, f.reader, signal);
  expect(await capture()).toMatchObject({ status: "partial", assets: 1 });
  expect(mints).toEqual([lateMint]);
  expect(readCoverage(f.output.data, f.proof)?.assets["synthetic-alpha"]?.mint.value).toBe(lateMint);
  expect(await capture()).toMatchObject({ status: "already-captured" });
  expect(mints).toEqual([lateMint]);
});

test("the daily coverage sweep backfills yesterday after reading recovers and reuses the saved result", async () => {
  const old = await fixture(false, undefined, undefined, [], "open-solana");
  const today = await fixture(false, old.output, { id: "2099-01-02", sequence: 2 });
  const asOf = () => Date.parse("2099-01-03T00:00:00Z");
  const lookups: string[] = [];
  const lookup: FinalizedLookup = (cluster, signature) => {
    const f = signature === old.proof.signature ? old : today;
    lookups.push(f.proof.roundId);
    return f.inputs.lookup(cluster, signature);
  };
  const mints: string[] = [];
  let outage = true;
  const registry: Pick<MarketRegistry, "coinDetails"> = { async coinDetails(id) {
    return { asset: { ...asset(id, "Synthetic Alpha", 10), solanaMint: lateMint }, reason: null };
  } };
  const source: OnchainSource = { async forMint(mint) {
    mints.push(mint);
    return { metrics: missingMetrics(outage ? "request-failed" : "not-returned"),
      requests: { attempted: 1, succeeded: outage ? 0 : 1 } };
  } };
  const inputs = { ...old.inputs, lookup };
  expect(await coverDailyRound(old.output, old.proof.roundId, inputs, registry, source, asOf, signal))
    .toMatchObject({ assets: 0 });
  await readDailyRound(old.output, old.proof.roundId, inputs, old.reader, signal);
  const sweep = () => coverPendingDailyRounds(old.output, inputs, registry, source, asOf, signal);
  expect((await sweep()).map(({ roundId }) => roundId)).toEqual([today.proof.roundId, old.proof.roundId]);
  expect(mints).toEqual([lateMint]);
  expect(readCoverage(old.output.data, old.proof)?.assets["synthetic-alpha"]?.mint.value).toBe(lateMint);
  outage = false;
  expect((await sweep()).map(({ roundId }) => roundId)).toEqual([today.proof.roundId, old.proof.roundId]);
  expect(mints).toEqual([lateMint, lateMint]);
  lookups.length = 0;
  expect((await sweep()).map(({ roundId }) => roundId)).toEqual([today.proof.roundId]);
  expect(lookups).toEqual([today.proof.roundId]);
  expect(mints).toEqual([lateMint, lateMint]);
});

const fixtureOrigin = "https://site.example.invalid";
const fixtureHistory: PriceHistory = {
  async priceRange(_id, from) { return [{ timestamp: from, priceUsd: 10 }]; },
  async priceHistory() { return [{ date: "2099-01-02", priceUsd: 12 }]; },
};

function releaseFixture(f: Awaited<ReturnType<typeof fixture>>, dataOverride?: string, root = dirname(f.output.data)) {
  const sourceRoot = realpathSync(process.cwd());
  const deploy = join(root === sourceRoot ? temp() : root, "deploy");
  const logs: string[] = [];
  const steps: string[] = [];
  writeJson(join(deploy, ".vercel/project.json"), { projectId });
  const markers = join(f.output.state, "privacy-markers.json");
  if (!existsSync(markers)) writeJson(markers, []);
  const env: Record<string, string | undefined> = {
    STONKS_DATA_DIR: dataOverride, STONKS_STATE_DIR: f.output.state, STONKS_DEPLOY_DIR: deploy, STONKS_SITE_ORIGIN: fixtureOrigin,
    PATH: process.env.PATH,
  };
  const run = ({ lookup = f.inputs.lookup, afterBuild, afterUpload, realBuild = false, omitUpload, scheduled = false }: {
    lookup?: FinalizedLookup; afterBuild?: (output: string) => void; afterUpload?: () => void;
    realBuild?: boolean; omitUpload?: string; scheduled?: boolean;
  } = {}) => {
    const server = releaseServer({ omit: omitUpload });
    uploaded = server.uploaded;
    const home = join(dirname(deploy), "home");
    return runRelease({ root, home, bun: process.execPath, env, scheduled }, {
      ...releasePorts,
      hasSite(actualRoot) {
        expect(actualRoot).toBe(root);
        return releasePorts.hasSite(sourceRoot);
      },
      workspace(actualRoot, ...args) {
        expect(actualRoot).toBe(root);
        return releasePorts.workspace(sourceRoot, ...args);
      },
      snapshot(data, state, input) {
        expect(data).toBe(f.output.data);
        return snapshotRelease(data, state, input, async (cluster, signature) => {
          await withWriterLock(state, async () => {});
          return lookup(cluster, signature);
        });
      },
      async run(command) {
        const { args, env: buildEnv, cwd } = command;
        const cache = scheduled && args[1] === "-y" ? join(home, ".local", "state", "stonks-index", "npm-cache") : undefined;
        expect(buildEnv.npm_config_cache).toBe(cache);
        steps.push(args[1] === "-y" ? args[3]! : args[1]!);
        await withWriterLock(f.output.state, async () => {});
        if (args[1] === "run") {
          expect(cwd).toBe(root);
          const data = buildEnv.STONKS_SITE_DATA_DIR!;
          const site = buildEnv.STONKS_BUILD_SITE_DIR!;
          const output = join(site, "out");
          if (realBuild) await releasePorts.run(command);
          else {
            prepareProofs(data, site);
            prepareHome(data, site);
            cpSync(join(site, "public"), output, { recursive: true });
            writeFileSync(join(output, "index.html"), "<h1>Synthetic board</h1>");
            mkdirSync(join(output, "proof"));
            writeFileSync(join(output, "proof/index.html"), "<h1>Synthetic proof</h1>");
            mkdirSync(join(output, "record"));
            writeFileSync(join(output, "record/index.html"), "<h1>Synthetic record</h1>");
            mkdirSync(join(output, "visibility"));
            writeFileSync(join(output, "visibility/index.html"), "<h1>Synthetic visibility</h1>");
          }
          afterBuild?.(output);
        }
        if (args[1] === "scripts/secret-scan.ts" && realBuild) await releasePorts.run(command);
        const reply = args[1] === "-y" ? await server.run(command) : "";
        if (args[3] === "deploy") afterUpload?.();
        return reply;
      },
      which: () => "/fixture-bin/npx",
      fetchHash: server.fetchHash,
      now: () => new Date("2099-01-03T15:00:00Z"),
      async sleep() {},
      log: line => logs.push(line),
    });
  };
  let uploaded = new Map<string, Buffer>();
  const served = (path: string) => uploaded.get(path);
  const servedJson = <T>(path: string): T => JSON.parse(served(path)!.toString());
  return { run, served, servedJson, logs, steps, markers, env };
}

test.each(["reader", "prices", "pools"] as const)("releases a finalized receipt with a %s gap", async failure => {
  const f = await fixture(false, undefined, undefined, [{
    ...asset("synthetic-alpha", "Synthetic Alpha", 10), homeChain: "solana", solanaMint: snapshotMint,
  }]);
  const reader = failure === "reader" ? createReader1(() => ({ async ask() {
    return { kind: "unavailable", code: "signed-out", dispatched: false };
  } })) : f.reader;
  expect(await readPendingDailyRounds(f.output, f.inputs, reader, signal, () => {})).toBe(failure === "reader" ? 1 : 0);

  const history = failure === "prices" ? { ...fixtureHistory, async priceRange() {
    throw new RunError("Fixture price provider unavailable");
  } } : fixtureHistory;
  await scoreDailyRounds(f.output, f.inputs, history, Date.parse("2099-01-03T00:00:00Z"), signal);

  if (failure === "pools") {
    const request = Object.assign(async () => new Response(null, { status: 429 }), { preconnect() {} });
    const source = coinGeckoOnchain(request, 0);
    expect(await coverDailyRound(f.output, undefined, f.inputs,
      { async coinDetails() { throw new Error("Unexpected mint lookup"); } }, source, coverageNow, signal))
      .toMatchObject({ roundId, status: "all-requests-failed", exitCode: 1 });
  }

  expect(await publish(f.output, f.inputs.guard, fixtureOrigin)).toMatchObject({ roundId, readingReady: failure !== "reader" });
  const release = releaseFixture(f);
  expect(await release.run({ scheduled: failure === "reader" })).toBe(true);
  expect(release.logs.at(-1)).toContain(`round ${roundId} served`);
  expect(release.served(`proof-files/rounds/${roundId}.answers.json`)).toEqual(readFileSync(f.answersFile));
  expect(release.servedJson(`proof-files/proofs/${roundId}.json`)).toEqual(f.proof);
  expect(release.servedJson<FeedPayload>("feed.json").rounds[0]).toMatchObject({
    roundId, readingReady: failure !== "reader", proofLink: `/proof/#${roundId}`,
  });
  const servedAsset = release.servedJson<AssetPayload>("assets.json").assets[0];
  if (failure === "prices") {
    expect(servedAsset?.majorityPicks[0]).toMatchObject({
      roundId, entry: null, horizons: [{ closeAt: "2099-01-03T00:00:00.000Z", status: "pending", value: null },
        { days: 3 }, { days: 7 }],
    });
  }
  if (failure === "pools") {
    expect(servedAsset?.market.onchain).toMatchObject({
      capturedAt: "2099-01-02T00:00:00.000Z", metrics: { liquidityUsd: { value: null, reason: "rate-limited" } },
    });
  }
});

test("scores a later round after an older lookup fails and publishes dated scoring status and unavailable counts", async () => {
  const older = await fixture();
  const currentId = "2099-01-02";
  const current = await fixture(false, older.output, { id: currentId, sequence: 2 });
  for (const f of [older, current]) await readDailyRound(f.output, f.proof.roundId, f.inputs, f.reader, signal);
  const lookup: FinalizedLookup = (cluster, signature) => {
    if (signature === older.proof.signature) throw new RunError("Fixture proof lookup failed");
    return current.inputs.lookup(cluster, signature);
  };
  const score = await scoreDailyRounds(current.output, { ...current.inputs, lookup }, {
    ...fixtureHistory, async priceHistory() { return []; },
  }, Date.parse("2099-01-04T00:00:00Z"), signal);
  expect(score).toEqual({ status: "partial", roundIds: [currentId],
    failed: [{ roundId, error: "Fixture proof lookup failed" }] });
  await publish(current.output, current.inputs.guard, fixtureOrigin);
  const recordFile = join(current.output.data, "site", "record.json");
  const record = readJson<RecordPayload>(recordFile);
  expect(record.unscoredByRound).toEqual({ [roundId]: "scoring-pending" });
  expect(record.picks.map(pick => pick.roundId)).toEqual([currentId]);
  expect(record.models[0]?.horizons[0]?.assetReturn).toMatchObject({ count: 0, pending: 0, unavailable: 1 });
  writeFileSync(older.scoresFile, "{");
  await publish(current.output, current.inputs.guard, fixtureOrigin);
  const recovered = readJson<RecordPayload>(recordFile);
  expect(recovered.unscoredByRound).toEqual({ [roundId]: "scoring-unavailable" });
  expect(recovered.picks.map(pick => pick.roundId)).toEqual([currentId]);
});

test.each(["missing completion", "interrupted publication", "missing old proof", "altered staged proof",
  "unproven staged answers"] as const)(
  "release rejects %s", async failure => {
    const older = await fixture();
    const currentId = "2099-01-02";
    const releaseOne = await publish(older.output, older.inputs.guard, fixtureOrigin);
    const oldFeed = readFileSync(join(older.output.data, "site", "feed.json"));
    expect(releaseOne.roundId).toBe(roundId);
    const current = await fixture(false, older.output, { id: currentId, sequence: 2 });
    await publish(current.output, current.inputs.guard, fixtureOrigin);
    const release = releaseFixture(current);
    if (failure === "missing completion") rmSync(join(current.output.data, "site", ".publication.json"));
    if (failure === "interrupted publication") writeFileSync(join(current.output.data, "site", "feed.json"), oldFeed);
    if (failure === "missing old proof") rmSync(older.proofFile);
    const lookup: FinalizedLookup = (cluster, signature) =>
      signature === older.proof.signature ? older.inputs.lookup(cluster, signature) : current.inputs.lookup(cluster, signature);
    expect(await release.run({ lookup, afterBuild(output) {
      if (failure === "altered staged proof") {
        const file = join(output, "proof-files", "proofs", roundId + ".json");
        writeFileSync(file, readFileSync(file, "utf8") + "\n");
      }
      if (failure === "unproven staged answers") {
        writeFileSync(join(output, "proof-files", "rounds", "2099-01-03.answers.json"), "unproven fixture answers");
      }
    } })).toBe(false);
    expect(release.logs.at(-1)).toContain(
      ["missing completion", "missing old proof"].includes(failure) ? "read failed" :
        failure === "unproven staged answers" ? "scan failed" : "proof failed");
    expect(release.steps).not.toContain("deploy");
    expect(Boolean(release.served("home.json"))).toBe(false);
  },
);

test.each([false, true])("release builds and scans the actual Next export and detects an omitted rendered file (%s)", async omit => {
  const repo = realpathSync(process.cwd());
  const f = await fixture(false, undefined, { id: "2099-01-03", sequence: 3 });
  await readDailyRound(f.output, f.proof.roundId, f.inputs, f.reader, signal);
  await publish(f.output, f.inputs.guard, fixtureOrigin);
  const release = releaseFixture(f, relative(repo, f.output.data), repo);
  const original = readFileSync(f.answersFile);
  const answerPath = `proof-files/rounds/${f.proof.roundId}.answers.json`;
  expect(await release.run({ realBuild: true, omitUpload: omit ? "record/index.html" : undefined,
    afterBuild(output) {
      expect(relative(repo, realpathSync(output))).toMatch(/^\.release-build-[^/]+\/site\/out$/);
      expect(readFileSync(join(output, "index.html"), "utf8")).toContain("Synthetic Alpha");
    },
  })).toBe(!omit);
  if (omit) {
    expect(release.logs.at(-1)).toContain("candidate files differ");
    expect(release.steps).not.toContain("promote");
  } else expect(release.logs.at(-1)).toContain(`round ${f.proof.roundId} served`);
  expect(release.served(answerPath)).toEqual(original);
}, 120_000); // a real Next build of the fixture site

test.each(["equal", "ancestor", "alias"] as const)("release protects collected data from a linked deploy folder that is its %s", async kind => {
  const root = temp();
  const data = join(temp(), "container", "data");
  const f = await fixture(false, paths(join(root, "private"), data));
  await publish(f.output, f.inputs.guard, fixtureOrigin);
  const release = releaseFixture(f, relative(root, data), root);
  const deploy = kind === "ancestor" ? dirname(data) : data;
  writeJson(join(deploy, ".vercel", "project.json"), {});
  const expected = readFileSync(f.answersFile);
  if (kind === "alias") {
    const alias = join(root, "linked-data");
    symlinkSync(deploy, alias);
    release.env.STONKS_DEPLOY_DIR = alias;
  } else {
    release.env.STONKS_DEPLOY_DIR = deploy;
  }
  expect(await release.run()).toBe(false);
  expect(release.logs.at(-1)).toContain("workspace failed — Deploy folder must be separate from private state and publication data");
  expect(readFileSync(f.answersFile)).toEqual(expected);
  expect(readJson(f.proofFile)).toEqual(f.proof);
});

test.each(["answers", "memo", "privacy guard", "upload-time privacy guard", "upload-time badge marker", "export scan"] as const)(
  "release blocks a failed %s check", async failure => {
  const marker = "fixture-history-marker";
  const f = await fixture(false, undefined, undefined, [asset("synthetic-special", "Synthetic & Special", 10)], undefined, marker);
  await publish(f.output, f.inputs.guard, fixtureOrigin);
  const release = releaseFixture(f);
  if (failure === "answers") writeFileSync(f.answersFile, Buffer.concat([readFileSync(f.answersFile), Buffer.from(" ")]));
  expect(await release.run({
    lookup: failure === "memo" ? async () => ({ status: "finalized", memo: { ...f.memo, slot: 2 } }) : f.inputs.lookup,
    afterBuild(output) {
      if (failure === "privacy guard") writeJson(release.markers, [marker]);
      if (failure === "export scan") writeFileSync(join(output, "index.html"), "STONKS_" + "SECRET_SCAN_TEST_MARKER_RELEASE");
    },
    afterUpload() {
      if (failure === "upload-time privacy guard") writeJson(release.markers, [marker]);
      if (failure === "upload-time badge marker") {
        writeJson(release.markers, ["Synthetic & Special · AI visibility: pending"]);
      }
    },
  })).toBe(false);
  if (failure === "upload-time privacy guard" || failure === "upload-time badge marker") {
    expect(release.steps).toContain("deploy");
    expect(release.steps).not.toContain("promote");
    expect(release.logs.at(-1)).toContain("privacy check");
    if (failure === "upload-time badge marker") {
      expect(release.served("badges/synthetic-special.svg")?.toString()).toContain("Synthetic &amp; Special · AI visibility: pending");
    }
    return;
  }
  expect(release.logs.at(-1)).toContain(failure === "export scan" ? "scan failed" : "proof failed");
  expect(release.steps).toEqual(["run", "scripts/secret-scan.ts"]);
  expect(Boolean(release.served("home.json"))).toBe(false);
});

test("release reuses finality evidence but rechecks privacy and saved bytes on every run", async () => {
  const marker = "fixture-finality-marker";
  const f = await fixture(false, undefined, undefined, [], undefined, marker);
  await publish(f.output, f.inputs.guard, fixtureOrigin);
  const release = releaseFixture(f);
  release.env.STONKS_RELEASE_DRY_RUN = "1";
  expect(await release.run()).toBe(true);
  const lookup = () => { throw new Error("Historical RPC unavailable"); };
  expect(await release.run({ lookup })).toBe(true);
  expect(await release.run({ lookup, afterBuild: () => writeJson(release.markers, [marker]) })).toBe(false);
  expect(release.logs.at(-1)).toContain("privacy check");
  writeJson(release.markers, []);
  writeFileSync(f.answersFile, Buffer.concat([readFileSync(f.answersFile), Buffer.from(" ")]));
  expect(await release.run({ lookup })).toBe(false);
  expect(release.logs.at(-1)).toContain("committed bytes");
});

test("stuck sign-in hooks are recorded once and the committed round reads, scores and releases", async () => {
  const f = await fixture();
  const install = temp();
  const authHook = join(install, "fixture-hook");
  const executable = join(install, "fixture-model");
  writeFileSync(authHook, "fixture", { mode: 0o700 });
  writeFileSync(executable, "fixture", { mode: 0o700 });
  const tool = { install, executable, sandbox: false, authVerifiedAt: "2099-01-01T00:00:00Z" };
  writeJson(join(f.output.state, "panel.json"), {
    version: 1, reserveThrough: "2099-01-09T00:00:00Z", tools: { claude: { ...tool, ownConfig: true } },
  });
  const blocked = ["gpt", "grok"];
  for (const id of blocked) {
    const root = mkdtempSync(join(realpathSync(tmpdir()), "stonks-panel-"));
    scratch.push(root);
    const area = { root, home: join(root, "home"), cwd: join(root, "work"), temporary: join(root, "tmp") };
    for (const directory of [area.home, area.cwd, area.temporary]) mkdirSync(directory);
    writeJson(join(f.output.state, "panel-bindings", id + ".json"), { tool: { ...tool, authHook }, area });
  }
  const tried: string[] = [];
  const panel = livePanel(f.output, { now: coverageNow, sleep: async () => {}, pollCount: 1 }, async ({ cmd }) => {
    if (cmd[0] === authHook) {
      expect(cmd[1]).toBe("release");
      tried.push(cmd[2]!);
      return { exitCode: 1, stdout: "", stderr: "/Volumes/fixture/private-hook-output" };
    }
    return { exitCode: 0, stderr: "", stdout: [
      { type: "system", subtype: "init", model: pin.model, tools: ["StructuredOutput"] },
      { type: "result", subtype: "success", structured_output: readOutput },
    ].map(event => JSON.stringify(event)).join("\n") };
  });
  const logs: string[] = [];
  const recover = () => panel.recoverRoundBindings(line => logs.push(line));
  await withWriterLock(f.output.state, recover);
  await withWriterLock(f.output.state, async () => {
    await recover();
    expect(await readPendingDailyRounds(f.output, f.inputs, createReader1(panel.readerModel), signal, () => {})).toBe(0);
    expect((await scoreDailyRounds(f.output, f.inputs, fixtureHistory, coverageNow(), signal)).roundIds).toEqual([roundId]);
    expect(await publish(f.output, f.inputs.guard, fixtureOrigin)).toMatchObject({ roundId, readingReady: true });
  });
  expect(tried).toEqual([...blocked, ...blocked]);
  expect(logs).toEqual(["2099-01-02 sign-in release needs the lead (recorded in method-events for gpt, grok)."]);
  for (const id of blocked) {
    expect(readJson(join(f.output.state, "method-events", `2099-01-02-${id}-binding-recovery.json`)))
      .toEqual({ date: "2099-01-02", tool: id, code: "sign-in-release-blocked" });
    expect(existsSync(join(f.output.state, "panel-bindings", id + ".json"))).toBe(true);
  }
  const release = releaseFixture(f);
  expect(await release.run()).toBe(true);
  expect(release.logs.at(-1)).toContain(`round ${roundId} served`);
  expect(Boolean(release.served("method-events"))).toBe(false);
  expect(release.served(`proof-files/rounds/${roundId}.answers.json`))
    .toEqual(readFileSync(f.answersFile));
});

test("an unrecovered legacy Claude binding blocks both version and model launches in own-config mode", async () => {
  const state = temp();
  const install = temp();
  const executable = join(install, "fixture-model");
  writeFileSync(executable, "fixture", { mode: 0o700 });
  const tool = { install, executable, ownConfig: true, sandbox: false, authVerifiedAt: "2099-01-01T00:00:00Z" };
  const launches: string[][] = [];
  const runner = panelRunner(process.cwd(), async ({ cmd }) => {
    launches.push(cmd);
    return { exitCode: 0, stdout: "fixture 1.0", stderr: "" };
  });
  await withWriterLock(state, async () => {
    writeJson(join(state, "panel-bindings", "claude.json"), { fixture: "legacy-binding" });
    await expect(runner.version("claude", tool)).rejects.toThrow("Interrupted panel binding needs recovery");
    expect(await runner.readerProvider(tool).ask(CLAUDE_READER_MEMBER, "fixture", signal))
      .toMatchObject({ kind: "unavailable", code: "tool-unverified", dispatched: false });
  });
  expect(launches).toEqual([]);
});

test("mini script retries collection and releases after enrichment failures when collection and publish succeed", () => {
  const directory = temp();
  const log = join(directory, "calls");
  writeFileSync(join(directory, "bun"), `#!/bin/sh
printf '%s\n' "$3 $5" >> "$SCRIPT_LOG"
if [ "$3" = "collect" ]; then
  attempt=$(grep -c '^collect ' "$SCRIPT_LOG")
  printf '{"attempt":%s}\\n' "$attempt"
  if [ "$FAIL_STAGE" = "once" ] && [ "$attempt" -eq 1 ]; then exit 7; fi
fi
if [ "$FAIL_STAGE" = "$3" ]; then exit 7; fi
`, { mode: 0o700 });
  writeFileSync(join(directory, "sleep"), `#!/bin/sh
printf '%s\n' "sleep $1" >> "$SCRIPT_LOG"
`, { mode: 0o700 });
  const cases = [["once", 2, 0, "", true], ["collect", 3, 7, "0", false], ["read", 1, 0, "", true],
    ["score", 1, 0, "", true], ["coverage", 1, 0, "", true], ["publish", 1, 7, "", false],
    ["release", 1, 7, "", true], ["", 1, 0, "", true]] as const;
  for (const [failure, count, exitCode, delay, released] of cases) {
    writeFileSync(log, "");
    const result = Bun.spawnSync(["sh", "scripts/collect-mini.sh"], { env: {
      ...process.env, HOME: directory, PATH: `${directory}:${process.env.PATH}`,
      SCRIPT_LOG: log, FAIL_STAGE: failure, STONKS_COLLECT_RETRY_SECONDS: delay,
    } });
    expect(result.exitCode).toBe(exitCode);
    const collection = Array.from({ length: count }, (_, index) =>
      index === 0 ? ["collect --scheduled"] : [`sleep ${delay || 180}`, "collect --scheduled"]).flat();
    expect(readFileSync(log, "utf8")).toBe([...collection, "read --pending", "score ", "coverage ", "publish ",
      ...(released ? ["release --scheduled"] : [])].join("\n") + "\n");
    expect(result.stdout.toString().trim().split("\n").map(line => JSON.parse(line))).toEqual(
      Array.from({ length: count }, (_, index) => ({ attempt: index + 1 })));
    if (["read", "score", "coverage"].includes(failure)) {
      expect(result.stderr.toString()).toContain(`Daily enrichment failed (${failure}, exit 7)`);
    }
  }
});
