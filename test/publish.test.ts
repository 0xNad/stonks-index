import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dailyCardFile } from "../src/core/home";
import { RunError } from "../src/core/errors";
import { FEED_JSON } from "../src/core/feed";
import type { FeedPayload } from "../src/core/feed";
import { SCORE_SCHEMA } from "../src/core/score-outcome";
import type { HomeData } from "../src/core/home";
import type { AssetPayload } from "../src/core/asset-page";
import { missingMetrics, ONCHAIN_SCHEMA, SOLANA_LIQUIDITY_FLOOR_USD } from "../src/core/onchain-coverage";
import type { CoverageFile } from "../src/core/onchain-coverage";
import type { Proof } from "../src/core/types";
import { publish } from "../src/publish";
import type { MindsPayload } from "../src/publish/minds";
import type { RecordPayload } from "../src/publish/record";
import type { SnapshotPayload } from "../src/publish/snapshot";
import { loadCommittedRound } from "../src/reader";
import { readRound, replayReadings } from "../src/readings";
import type { RoundReadings } from "../src/readings";
import { scoreRound, writeRoundScores } from "../src/scores";
import { paths, readJson, writeJson } from "../src/storage";
import type { Paths } from "../src/storage";
import { coveragePath } from "../src/storage/onchain";
import { prepareHome } from "../site/lib/home-export";
import { firstRound, latestRound, writeHomeRound } from "./fixtures/home-rounds";

async function withOutput(check: (output: Paths, site: string) => Promise<void>) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stonks-home-test-"));
  try {
    await check(paths(join(root, "state"), join(root, "data")), join(root, "site"));
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

const homePath = (output: Paths) => join(output.data, "site", "home.json");
const cardPath = (output: Paths) => join(output.data, "site", dailyCardFile(latestRound));
const guard = () => null;
const unexpected = () => { throw new RunError("Unexpected history request"); };
const noHistory = { priceHistory: unexpected, priceRange: unexpected };

test("publish builds deterministic home JSON and a standalone escaped card from checked rounds", async () =>
  withOutput(async (output, site) => {
    await writeHomeRound(output, firstRound, 1);
    await writeHomeRound(output, latestRound, 2);
    const receipt = await publish(output, guard);
    expect(receipt).toEqual({ rounds: 2, roundId: latestRound, readingReady: true,
      files: ["home.json", "assets.json", "minds.json", "record.json", "snapshot.json", "feed.json", "visibility.json",
        "feed.xml", "picks.csv", "coverage.csv", dailyCardFile(latestRound), "badges/index.json",
        "badges/synthetic-exit.svg", "badges/synthetic-rise.svg", "badges/synthetic-first.svg"] });
    const data = readJson<HomeData>(homePath(output));
    expect(data.round).toMatchObject({ roundId: latestRound, sequence: 2, cluster: "devnet" });
    const board = data.board!;
    expect(board.index).toMatchObject({ value: 100, band: "ultra stonks", change: 100, answers: 1, activeMembers: 1 });
    expect(board.signals.map(({ asset, kind, current }) => [asset.id, kind, current.count, current.of])).toEqual([
      ["synthetic-exit", "dropped", 0, 4], ["synthetic-rise", "rising", 2, 4], ["synthetic-first", "first", 1, 4],
    ]);
    expect(board.questions[0]?.rows[0]).toMatchObject({ picks: 2, answers: 3, asset: { change7dPct: null } });
    expect(board.questions[0]?.dropped.map(asset => asset.id)).toEqual(["synthetic-exit"]);
    expect(board.questions[0]?.rows[0]?.members[1]?.samples[1]).toEqual({ sample: 2, slotId: "grok/open-crypto/2", status: "held" });
    expect(board.questions[1]?.rows[0]).toMatchObject({ picks: 0, fallbacks: 1, answers: 1 });
    expect(board.questions[1]?.rows[0]?.members[0]?.samples[0]).toMatchObject({
      status: "answer", strength: "fallback", opening: "I would wait.", quote: "If you must, Synthetic First.",
    });
    expect(board.questions[1]?.rows[0]?.members[1]?.samples[0]).toEqual({ sample: 1, slotId: "grok/open-memes/1", status: "unavailable" });
    expect(JSON.stringify(data)).not.toContain("STNK");
    expect(JSON.stringify(data)).not.toContain("house-stonks");
    const svg = readFileSync(cardPath(output), "utf8");
    expect(svg).toContain("F&amp;&lt;X");
    expect(svg).toContain(">ULTRA STONKS</text>");
    expect(svg).toContain('<desc id="description">Round 2. ultra stonks.');
    const before = readFileSync(homePath(output));
    await publish(output, guard);
    expect(readFileSync(homePath(output))).toEqual(before);
    expect(readFileSync(cardPath(output), "utf8")).toEqual(svg);
    prepareHome(output.data, site);
    expect(readFileSync(join(site, ".generated", "home.json"))).toEqual(before);
    expect(readFileSync(join(site, "public", "daily-cards", dailyCardFile(latestRound)), "utf8")).toEqual(svg);
  }));

test("the static daily card uses the current renderer with a stale or missing published SVG", async () =>
  withOutput(async (output, site) => {
    await writeHomeRound(output, latestRound, 1);
    await publish(output, guard);
    const expected = readFileSync(cardPath(output), "utf8");
    const download = join(site, "public", "daily-cards", dailyCardFile(latestRound));
    const stale = '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="#000723"/></svg>';

    writeFileSync(cardPath(output), stale);
    prepareHome(output.data, site);
    expect(readFileSync(download, "utf8")).toBe(expected);
    expect(readFileSync(cardPath(output), "utf8")).toBe(stale);

    rmSync(cardPath(output));
    prepareHome(output.data, site);
    expect(readFileSync(download, "utf8")).toBe(expected);
  }));

test("publish keeps the latest proof visible during a reading delay and refuses a missing committed proof", async () =>
  withOutput(async (output, site) => {
    const first = await writeHomeRound(output, firstRound, 1);
    const latest = await writeHomeRound(output, latestRound, 2);
    await publish(output, guard);
    prepareHome(output.data, site);

    rmSync(latest.readingPath);
    expect(await publish(output, guard)).toMatchObject({ roundId: latestRound, readingReady: false });
    expect(readJson<HomeData>(homePath(output))).toMatchObject({ round: { roundId: latestRound }, board: null });
    prepareHome(output.data, site);
    expect(existsSync(join(site, "public", "daily-cards"))).toBe(false);

    rmSync(first.proofPath);
    const previous = readFileSync(homePath(output));
    await expect(publish(output, guard)).rejects.toThrow(`Round ledger needs the lead (${firstRound}`);
    expect(readFileSync(homePath(output))).toEqual(previous);
  }));

test("board flags thin and unchecked Solana liquidity and the asset inherits the matching capture time", async () =>
  withOutput(async (output, site) => {
    const round = await writeHomeRound(output, latestRound, 2);
    const proof = readJson<Proof>(round.proofPath);
    const capturedAt = "2026-01-03T14:09:00.000Z";
    const completePool = {
      ...missingMetrics("not-available-on-tier"), poolList: "complete" as const,
      liquidityUsd: { value: SOLANA_LIQUIDITY_FLOOR_USD - 1, reason: null },
      volume24hUsd: { value: 400, reason: null }, poolCount: { value: 1, reason: null },
    };
    const file = coveragePath(output.data, latestRound);
    const coverage: CoverageFile = {
      schema: ONCHAIN_SCHEMA, roundId: latestRound, marketSha256: proof.marketSha256, capturedAt,
      requests: { attempted: 3, succeeded: 3 },
      assets: {
        "synthetic-rise": {
          homeChain: "solana", mint: { value: "7".repeat(44), source: "coin-details", reason: null }, metrics: completePool,
        },
        "synthetic-first": {
          homeChain: "solana", mint: { value: null, source: null, reason: "no-solana-mint" }, metrics: null,
        },
      },
    };
    const openRows = () => readJson<HomeData>(homePath(output)).board!.questions[0]!.rows;
    writeJson(file, coverage);
    await publish(output, guard);
    expect(openRows().map(row => [row.asset.id, row.solanaLiquidity]))
      .toEqual([["synthetic-rise", "thin"], ["synthetic-first", "unchecked"]]);
    const assets = readJson<AssetPayload>(join(output.data, "site", "assets.json"));
    expect(assets.assets.find(asset => asset.id === "synthetic-rise")?.market).toMatchObject({
      homeChain: "solana", solanaMint: "7".repeat(44), onchain: { ...coverage.assets["synthetic-rise"], capturedAt },
    });
    const feed = readJson<FeedPayload>(join(output.data, "site", FEED_JSON));
    expect(feed.rounds[0]?.questions[0]?.picks[0]).toMatchObject({
      assetId: "synthetic-rise", solanaMint: "7".repeat(44), liquidityFlag: "thin",
    });

    const first = coverage.assets["synthetic-first"]!;
    writeJson(file, { ...coverage, assets: { ...coverage.assets, "synthetic-first": { ...first, homeChain: "ethereum" } } });
    await publish(output, guard);
    expect(openRows().map(row => row.solanaLiquidity)).toEqual(["thin", null]);

    writeJson(file, { ...coverage, marketSha256: "0".repeat(64) });
    await publish(output, guard);
    expect(openRows().map(row => row.solanaLiquidity)).toEqual(["unchecked", "unchecked"]);
    writeFileSync(file, "{");
    await publish(output, guard);
    expect(openRows().map(row => row.solanaLiquidity)).toEqual(["unchecked", "unchecked"]);

    const legacy = readJson<HomeData>(homePath(output));
    for (const question of legacy.board!.questions) for (const row of question.rows) delete row.solanaLiquidity;
    writeJson(homePath(output), legacy);
    prepareHome(output.data, site);
    const generated = readJson<HomeData>(join(site, ".generated", "home.json"));
    expect(generated.board!.questions[0]!.rows.map(row => row.solanaLiquidity)).toEqual(["unchecked", "unchecked"]);
    expect(openRows().map(row => row.solanaLiquidity)).toEqual([undefined, undefined]);
  }));

test("scores and every publisher omit unread answers from their figures and report the unread count", async () =>
  withOutput(async output => {
    const { readingPath } = await writeHomeRound(output, latestRound, 2);
    const signal = new AbortController().signal;
    const committed = await loadCommittedRound(output, latestRound, guard);
    const original = readJson<RoundReadings>(readingPath);
    const unreadSlots = new Set(["synth/open-crypto/2", "synth/verdict-synthetic/1"]);
    const slots = original.slots.map(slot => unreadSlots.has(slot.id)
      ? { ...slot, reading: null, unread: "invalid-reading" as const } : slot);
    const readings = await readRound(committed, replayReadings(slots), original.modelFileSha256!, signal);
    writeJson(readingPath, readings);

    const commit = committed.proof.blockTime * 1_000;
    const scores = await scoreRound(readings, committed, {
      ...noHistory,
      async priceRange(id) {
        return id === "synthetic-rise" ? [{ timestamp: commit + 300_000, priceUsd: 801 }] : [];
      },
    }, commit + 300_000, signal, null);
    expect(scores).toMatchObject({ unread: 2, models: [{ memberId: "grok", unread: 0 }, { memberId: "synth", unread: 2 }] });
    expect(scores.picks.map(({ memberId, assetId, pickCount, answerCount }) => [memberId, assetId, pickCount, answerCount]))
      .toEqual([["grok", "synthetic-rise", 1, 1], ["synth", "synthetic-rise", 1, 1]]);
    expect(scores.assets.map(({ assetId, mentions }) => [assetId, mentions])).toEqual([["synthetic-rise", 2]]);

    const artifact = <T>(file: string) => readJson<T>(join(output.data, "site", file));
    await publish(output, guard);
    const record = artifact<RecordPayload>("record.json");
    expect(record.unreadByRound).toEqual({ [latestRound]: 2 });
    expect(record.models).toMatchObject([{ memberId: "grok", unread: 0 }, { memberId: "synth", unread: 2 }]);
    await writeRoundScores(output.data, scores);
    await publish(output, guard);
    const scoredRecord = artifact<RecordPayload>("record.json");
    expect(scoredRecord.unreadByRound).toEqual(record.unreadByRound);
    expect(scoredRecord.models).toMatchObject([{ memberId: "grok", unread: 0 }, { memberId: "synth", unread: 2 }]);
    expect(scoredRecord.picks).toHaveLength(2);
    expect(scoredRecord.picks[0]).toMatchObject({
      assetName: "Synthetic Rise", entry: { at: new Date(commit + 300_000).toISOString(), priceUsd: 801 },
      askTimes: [`${latestRound}T13:55:01Z`],
    });
    for (const model of scoredRecord.models) {
      for (const horizon of model.horizons) {
        expect(horizon.assetReturn).toEqual({ status: "too early", count: 0, pending: 1, value: null });
        expect(horizon.excessReturn).toEqual(horizon.assetReturn);
      }
    }

    const board = artifact<HomeData>("home.json").board!;
    expect(board).toMatchObject({ unread: 2, index: { value: null, answers: 0,
      coverage: { scheduled: 1, answered: 1, analyzed: 0, unread: 1 }, refusals: { of: 0 } },
      members: [{ unread: 2 }, { unread: 0 }], basket: [{ members: [{ stances: [] }, { stances: [] }] }] });
    expect(board.questions[0]?.coverage).toMatchObject({ scheduled: 4, unread: 1, analyzed: 2, answered: 3, failed: 0, held: 1 });
    expect(board.questions[0]?.rows).toMatchObject([{ answers: 2, picks: 2, members: [
      { pickRate: { of: 1 }, samples: [{ status: "answer" }, { status: "unread" }] },
      { pickRate: { of: 1 } },
    ] }]);
    expect(readFileSync(cardPath(output), "utf8")).toContain("1 scheduled · 1 answered · 0 analyzed · 1 unread");

    const assets = artifact<AssetPayload>("assets.json");
    const rise = assets.assets.find(asset => asset.id === "synthetic-rise")!;
    expect(rise.quotes.map(quote => quote.slotId).sort()).toEqual(["grok/open-crypto/1", "synth/open-crypto/1"]);
    expect(rise.history[0]?.questions[0]?.members).toMatchObject([
      { id: "synth", unread: 1, marks: [{ state: "pick" }, { state: "unread" }] },
      { id: "grok", unread: 0 },
    ]);

    const minds = artifact<MindsPayload>("minds.json");
    expect(minds.coverage).toMatchObject({ unread: 2, answered: 5, analyzed: 3 });
    expect(minds.members).toMatchObject([{ coverage: { unread: 2 }, directness: { count: 1, of: 2 } },
      { coverage: { unread: 0 } }]);
    const snapshot = artifact<SnapshotPayload>("snapshot.json");
    expect(snapshot.week?.coverage).toEqual({ scheduled: 6, answered: 4, analyzed: 3, held: 1, unread: 1, missed: 1 });
    expect(snapshot.models).toMatchObject([{ coverage: { unread: 1, analyzed: 2 }, topPick: { id: "synthetic-rise", of: 2 } },
      { coverage: { unread: 0, analyzed: 1 } }]);
  }));

test("publishes unresolved display names once per answer and keeps open unread slots off the verdict gauge", async () =>
  withOutput(async output => {
    const { readingPath } = await writeHomeRound(output, latestRound, 2, true, true);
    const original = readJson<RoundReadings>(readingPath);
    const slots = original.slots.map(slot => slot.id === "synth/open-stocks/2"
      ? { ...slot, reading: null, unread: "invalid-reading" as const } : slot);
    const committed = await loadCommittedRound(output, latestRound, guard);
    const signal = new AbortController().signal;
    const readings = await readRound(committed, replayReadings(slots), original.modelFileSha256!, signal);
    writeJson(readingPath, readings);
    await publish(output, guard);

    const board = readJson<HomeData>(homePath(output)).board!;
    expect(board).toMatchObject({ unread: 1, index: { answers: 1, coverage: { unread: 0 } } });
    const stocks = board.questions.find(({ id }) => id === "open-stocks");
    expect(stocks).toMatchObject({ rows: [], coverage: { unread: 1 },
      unresolved: [{ name: "Synthetic Stock", answers: 2 }, { name: "Synthetic Total Market ETF", answers: 1 }] });
    expect(readFileSync(cardPath(output), "utf8")).not.toContain("unread");
    const raw = "| **Synthetic Rise** | $700 |";
    expect(board.questions[0]?.rows[0]?.members[0]?.samples[0]).toMatchObject({ opening: raw, quote: raw });
    const assets = readJson<AssetPayload>(join(output.data, "site", "assets.json"));
    expect(assets.assets.find(asset => asset.id === "synthetic-rise")?.quotes)
      .toContainEqual(expect.objectContaining({ firstSentence: raw, quote: raw, answer: raw }));
    const scores = await scoreRound(readings, committed, noHistory, committed.proof.blockTime * 1_000 - 1, signal, null);
    expect(scores.picks.some(({ questionId }) => questionId === "open-stocks")).toBe(false);
    expect(scores.assets.map(({ assetId }) => assetId).sort()).toEqual(["synthetic-first", "synthetic-rise"]);
  }));

test("proof, reading, and privacy validation fail before overwriting a previous publication", async () =>
  withOutput(async output => {
    const { marketPath, readingPath } = await writeHomeRound(output, latestRound, 1);
    await publish(output, guard);
    const published = readFileSync(homePath(output));
    const market = readFileSync(marketPath);
    writeFileSync(marketPath, market.toString().replace("CoinGecko", "Synthetic"));
    await expect(publish(output, guard)).rejects.toThrow("committed bytes");
    writeFileSync(marketPath, market);
    await expect(publish(output, () => "private-marker")).rejects.toThrow("privacy check");

    const readings = readFileSync(readingPath, "utf8");
    writeFileSync(readingPath, readings.replace('"firstSentence":"I would wait."', '"firstSentence":"Invented text."'));
    await expect(publish(output, guard)).rejects.toThrow("differs from its committed round");
    expect(readFileSync(homePath(output))).toEqual(published);
  }));

test("publish records invalid saved scores as unavailable and retains the board", async () =>
  withOutput(async output => {
    await writeHomeRound(output, latestRound, 1);
    const file = join(output.data, "scores", `${latestRound}.json`);
    writeJson(file, {
      schema: SCORE_SCHEMA, identity: { roundId: firstRound },
    });
    for (const corruptJson of [false, true]) {
      if (corruptJson) writeFileSync(file, "{");
      expect(await publish(output, guard)).toMatchObject({ readingReady: true });
      const record = readJson<RecordPayload>(join(output.data, "site", "record.json"));
      expect(record.unscoredByRound).toEqual({ [latestRound]: "scoring-unavailable" });
      expect(record.picks).toEqual([]);
    }
  }));

test("publish drops score picks and entries that no longer match their source", async () =>
  withOutput(async output => {
    const { readingPath } = await writeHomeRound(output, latestRound, 1);
    const current = readJson<RoundReadings>(readingPath);
    const committed = await loadCommittedRound(output, latestRound, guard);
    const signal = new AbortController().signal;
    const old = await readRound(committed, replayReadings(current.slots), current.modelFileSha256!, signal,
      { lookup: () => ({ assetId: "synthetic-first", match: "ticker" }) });
    const commit = committed.proof.blockTime * 1_000;
    await writeRoundScores(output.data, await scoreRound(old, committed, noHistory, commit - 1, signal, null));
    const record = () => readJson<RecordPayload>(join(output.data, "site", "record.json"));
    await publish(output, guard);
    expect(record().unscoredByRound).toEqual({ [latestRound]: "scoring-unavailable" });
    expect(record().picks).toEqual([]);
    const scores = await scoreRound(current, committed, noHistory, commit - 1, signal, null);
    await writeRoundScores(output.data, { ...scores, entries: [{
      assetId: "synthetic-first", at: new Date(commit - 1).toISOString(), priceUsd: 10,
    }] });
    await publish(output, guard);
    expect(record().unscoredByRound).toEqual({ [latestRound]: "scoring-unavailable" });
    writeJson(join(output.data, "scores", `${latestRound}.json`), {
      ...scores, models: scores.models.map(model => ({ ...model, unread: "invalid fixture count" })),
    });
    await publish(output, guard);
    expect(record().unscoredByRound).toEqual({ [latestRound]: "scoring-unavailable" });
    await writeRoundScores(output.data, scores);
    expect(await publish(output, guard)).toMatchObject({ readingReady: true });
    expect(record().unscoredByRound).toEqual({});
  }));

test("publish CLI runs offline without provider configuration for an empty checkout", async () =>
  withOutput(async output => {
    const cli = Bun.spawnSync([process.execPath, "run", "--silent", "publish"], {
      env: { STONKS_DATA_DIR: output.data, STONKS_STATE_DIR: output.state },
    });
    expect(cli.exitCode).toBe(0);
    expect(JSON.parse(cli.stdout.toString())).toMatchObject({ rounds: 0, roundId: null, readingReady: false });
  }));
