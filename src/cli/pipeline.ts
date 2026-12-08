import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { jsonBytes } from "../core/bytes";
import { RunError } from "../core/errors";
import { SCORE_SCHEMA } from "../core/score-outcome";
import { isAssetId } from "../core/asset-page";
import { isSolanaMint, ONCHAIN_SCHEMA, solanaCoverageApplies } from "../core/onchain-coverage";
import type { AssetCoverage, CoverageFile, CoverageMint, OnchainMetrics } from "../core/onchain-coverage";
import type { Proof } from "../core/types";
import type { Guard } from "../guard";
import type { CoinDetails, MarketRegistry } from "../market";
import type { OnchainSource } from "../market/onchain";
import { CLAUDE_READER_MEMBER } from "../panel/catalog";
import { loadCommittedRound, pendingReaderRounds, READER_VERSION } from "../reader";
import type { CliReaderPin, CommittedRound, FinalizedLookup, Reader } from "../reader";
import { readRound as deriveReadings, replayReadings } from "../readings";
import type { RoundReadings } from "../readings";
import { isHouseAsset, snapshotAssets } from "../readings/registry";
import { scoreRound, writeRoundScores } from "../scores";
import type { PriceHistory, RoundScores } from "../scores";
import { jsonFiles, readJson, writeJson } from "../storage";
import type { Paths } from "../storage";
import { coveragePath, readCoverage } from "../storage/onchain";

const readerPin: CliReaderPin = { model: CLAUDE_READER_MEMBER.model, route: CLAUDE_READER_MEMBER.route };
const readingsDirectory = (paths: Paths) => join(paths.data, "readings", READER_VERSION);
const sameJson = (a: unknown, b: unknown) => Buffer.from(jsonBytes(a)).equals(jsonBytes(b));

interface VerifiedInputs {
  guard: Guard;
  lookup: FinalizedLookup;
}

function storedReadings(file: string): RoundReadings {
  const stored = readJson<RoundReadings>(file);
  if (!Array.isArray(stored?.slots)) throw new RunError("Invalid stored reading");
  return stored;
}

function replayStored(stored: RoundReadings, round: CommittedRound, signal: AbortSignal) {
  return deriveReadings(round, replayReadings(stored.slots), stored.modelFileSha256 ?? readerPin, signal);
}

async function restoreReadings(file: string, round: CommittedRound, signal: AbortSignal): Promise<RoundReadings> {
  const stored = storedReadings(file);
  const readings = await replayStored(stored, round, signal);
  if (!sameJson(readings, stored)) throw new RunError("Stored reading differs from its round or pin");
  return readings;
}

function withoutRegistry({ assets: _assets, slots, ...reading }: RoundReadings) {
  return { ...reading, slots: slots.map(({ reading, ...slot }) => ({
    ...slot, reading: reading && { ...reading,
      names: reading.names.map(({ resolution: _resolution, house: _house, ...label }) => label) },
  })) };
}

export async function resolveDailyRoundAgain(paths: Paths, roundId: string, inputs: VerifiedInputs, signal: AbortSignal) {
  const round = await loadCommittedRound(paths, roundId, inputs.guard, inputs.lookup);
  const file = join(readingsDirectory(paths), `${roundId}.json`);
  if (!existsSync(file)) throw new RunError("No stored reading to resolve again");
  const stored = storedReadings(file);
  const readings = await replayStored(stored, round, signal);
  if (!sameJson(withoutRegistry(readings), withoutRegistry(stored))) {
    throw new RunError("Stored reading differs from its round or pin");
  }
  const resolutions = (slot: RoundReadings["slots"][number]) =>
    slot.reading?.names.map(({ resolution }) => resolution) ?? [];
  const changedSlots = readings.slots.filter((slot, index) => !sameJson(resolutions(slot), resolutions(stored.slots[index]!)))
    .map(slot => slot.id);
  writeJson(file, readings);
  return { roundId, status: "resolved-again", changedSlots };
}

export async function readDailyRound(paths: Paths, roundId: string, inputs: VerifiedInputs, reader: Reader, signal: AbortSignal) {
  const round = await loadCommittedRound(paths, roundId, inputs.guard, inputs.lookup);
  const file = join(readingsDirectory(paths), `${roundId}.json`);
  if (existsSync(file)) {
    await restoreReadings(file, round, signal);
    return { roundId, status: "already-read" };
  }
  const readings = await deriveReadings(round, reader, readerPin, signal);
  writeJson(file, readings, true);
  return { roundId, status: "read" };
}

export async function readPendingDailyRounds(paths: Paths, inputs: VerifiedInputs, reader: Reader, signal: AbortSignal,
  report: (receipt: { roundId: string; status: string; error?: string }) => void): Promise<number> {
  const completed = new Set(jsonFiles(readingsDirectory(paths)).map(file => basename(file, ".json")));
  let exitCode = 0;
  for (const roundId of pendingReaderRounds(paths, completed)) {
    let receipt;
    try {
      receipt = await readDailyRound(paths, roundId, inputs, reader, signal);
    } catch (error) {
      exitCode = 1;
      receipt = { roundId, status: "failed",
        error: error instanceof RunError ? error.message : "The operation failed before completing its receipt" };
    }
    report(receipt);
  }
  return exitCode;
}

export async function scoreDailyRounds(paths: Paths, inputs: VerifiedInputs, history: PriceHistory, asOf: number, signal: AbortSignal) {
  const roundIds: string[] = [];
  const failed: { roundId: string; error: string }[] = [];
  for (const file of jsonFiles(readingsDirectory(paths))) {
    const roundId = basename(file, ".json");
    try {
      const round = await loadCommittedRound(paths, roundId, inputs.guard, inputs.lookup);
      const readings = await restoreReadings(file, round, signal);
      const scoreFile = join(paths.data, "scores", `${roundId}.json`);
      const stored = existsSync(scoreFile) ? readJson<RoundScores | { schema: "stonks-index/scores/2" }>(scoreFile) : null;
      if (stored && stored.schema !== SCORE_SCHEMA && stored.schema !== "stonks-index/scores/2") {
        throw new RunError("Unrecognized saved scores schema");
      }
      const previous = stored?.schema === SCORE_SCHEMA ? stored : null;
      const scores = await scoreRound(readings, round, history, asOf, signal, previous);
      await writeRoundScores(paths.data, scores);
      roundIds.push(roundId);
    } catch (error) {
      signal.throwIfAborted();
      failed.push({ roundId, error: error instanceof RunError ? error.message : "The operation failed before scoring the round" });
    }
  }
  return failed.length ? { status: "partial", roundIds, failed } : { status: "scored", roundIds };
}

function coverageReceipt(coverage: CoverageFile, reused = false) {
  const { roundId, requests, assets } = coverage;
  const gaps: Record<string, Record<string, string>> = {};
  for (const [id, { mint, metrics }] of Object.entries(assets)) {
    const fields: Record<string, string> = {};
    if (mint.reason) fields.mint = mint.reason;
    if (metrics) {
      const { poolList, ...values } = metrics;
      if (poolList !== "complete") fields.poolList = poolList;
      for (const [field, { reason }] of Object.entries(values)) {
        if (reason) fields[field] = reason;
      }
      if (metrics.honeypot.value === "unknown") fields.honeypot = "unknown";
    }
    if (Object.keys(fields).length) gaps[id] = fields;
  }
  const limited = Object.values(assets).some(asset => asset.metrics?.poolList === "rate-limited");
  const exitCode = requests.succeeded === 0 && (requests.attempted > 0 || limited) ? 1 : 0;
  const retry = !!exitCode || Object.values(gaps).some(fields =>
    Object.values(fields).some(reason => reason === "rate-limited" || reason === "request-failed"));
  const status = exitCode ? "all-requests-failed" : reused ? "already-captured"
    : Object.keys(gaps).length ? "partial" : "captured";
  return { roundId, status, exitCode, retry, assets: Object.keys(assets).length, requests, gaps };
}

async function coverageCoinDetails(registry: Pick<MarketRegistry, "coinDetails">, id: string, signal: AbortSignal): Promise<CoinDetails> {
  try {
    return await registry.coinDetails(id, signal);
  } catch {
    signal.throwIfAborted();
    return { asset: null, reason: "request-failed" };
  }
}

export async function coverDailyRound(paths: Paths, requested: string | undefined, inputs: VerifiedInputs,
  registry: Pick<MarketRegistry, "coinDetails">, source: OnchainSource, now: () => number, signal: AbortSignal,
  force = !!requested) {
  const latest = requested ? undefined : jsonFiles(paths.proofs).at(-1);
  const roundId = requested ?? (latest && basename(latest, ".json"));
  if (!roundId) return { roundId: null, status: "no-committed-round", exitCode: 0 };
  const round = await loadCommittedRound(paths, roundId, inputs.guard, inputs.lookup);
  const readingPath = join(readingsDirectory(paths), `${roundId}.json`);
  const readings = existsSync(readingPath) ? await restoreReadings(readingPath, round, signal) : null;
  const readingsSha256 = readings ? Bun.SHA256.hash(readFileSync(readingPath), "hex") : null;
  const namedForSolana = new Set(readings?.slots.filter(slot => slot.question === "open-solana")
    .flatMap(slot => slot.reading?.names.flatMap(name => name.resolution && !name.house ? [name.resolution.assetId] : []) ?? []));
  const candidates = [...snapshotAssets(round.market)].filter(([id, asset]) =>
    isAssetId(id) && !isHouseAsset(asset) && solanaCoverageApplies(asset, namedForSolana.has(id)));
  const candidateIds = candidates.map(([id]) => id).sort();
  const existing = !force && readCoverage(paths.data, round.proof);
  if (existing && sameJson(existing.candidateIds ?? Object.keys(existing.assets).sort(), candidateIds)) {
    const receipt = coverageReceipt(existing, true);
    if (!receipt.retry) {
      if (existing.readingsSha256 !== readingsSha256) {
        writeJson(coveragePath(paths.data, roundId), { ...existing, readingsSha256 });
      }
      return receipt;
    }
  }
  const captured: [string, AssetCoverage][] = [];
  const byMint = new Map<string, OnchainMetrics>();
  const requests = { attempted: 0, succeeded: 0 };
  for (const [id, asset] of candidates) {
    signal.throwIfAborted();

    let homeChain = asset.homeChain;
    let mint: CoverageMint;
    if (isSolanaMint(asset.solanaMint)) {
      mint = { value: asset.solanaMint, source: "snapshot", reason: null };
    } else {
      requests.attempted++;
      const details = await coverageCoinDetails(registry, id, signal);
      if (details.asset) {
        requests.succeeded++;
        homeChain = details.asset.homeChain ?? homeChain;
        mint = isSolanaMint(details.asset.solanaMint)
          ? { value: details.asset.solanaMint, source: "coin-details", reason: null }
          : { value: null, source: null, reason: "no-solana-mint" };
        if (isHouseAsset({ ...asset, ...details.asset, solanaMint: mint.value })) continue;
      } else {
        mint = { value: null, source: null, reason: details.reason };
      }
    }

    let metrics: OnchainMetrics | null = null;
    if (mint.value && solanaCoverageApplies({ id, homeChain }, namedForSolana.has(id))) {
      metrics = byMint.get(mint.value) ?? null;
      if (!metrics) {
        const capture = await source.forMint(mint.value, signal);
        requests.attempted += capture.requests.attempted;
        requests.succeeded += capture.requests.succeeded;
        metrics = capture.metrics;
        byMint.set(mint.value, metrics);
      }
    }
    captured.push([id, { homeChain, mint, metrics }]);
  }
  signal.throwIfAborted();
  const coverage: CoverageFile = {
    schema: ONCHAIN_SCHEMA, roundId, marketSha256: round.proof.marketSha256,
    capturedAt: new Date(now()).toISOString(), requests, candidateIds, readingsSha256, assets: Object.fromEntries(captured),
  };
  writeJson(coveragePath(paths.data, roundId), coverage);
  return coverageReceipt(coverage);
}

export async function coverPendingDailyRounds(paths: Paths, inputs: VerifiedInputs, registry: Pick<MarketRegistry, "coinDetails">,
  source: OnchainSource, now: () => number, signal: AbortSignal) {
  const outcomes = [];
  for (const [index, proofFile] of jsonFiles(paths.proofs).reverse().entries()) {
    const roundId = basename(proofFile, ".json");
    try {
      if (index > 0) {
        const file = join(readingsDirectory(paths), roundId + ".json");
        if (!existsSync(file)) continue;
        const capture = readCoverage(paths.data, readJson<Proof>(proofFile));
        if (capture?.readingsSha256 === Bun.SHA256.hash(readFileSync(file), "hex") && !coverageReceipt(capture).retry) continue;
      }
      outcomes.push(await coverDailyRound(paths, roundId, inputs, registry, source, now, signal, false));
    } catch (error) {
      signal.throwIfAborted();
      outcomes.push({ roundId, status: "failed", exitCode: 1,
        error: error instanceof RunError ? error.message : "The operation failed before capturing pool data" });
    }
  }
  return outcomes;
}
