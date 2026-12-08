import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareHome } from "../site/lib/home-export";
import { boardAgreementLabel, boardChangeLabels } from "../src/core/board-agreement";
import { FEED_JSON, FEED_RSS, feedRss } from "../src/core/feed";
import type { FeedPayload } from "../src/core/feed";
import type { HomeData } from "../src/core/home";
import { todaysRead } from "../src/core/home-read";
import { publish } from "../src/publish";
import { loadCommittedRound } from "../src/reader";
import { readRound } from "../src/readings";
import { paths, readJson, writeJson } from "../src/storage";
import type { Paths } from "../src/storage";
import { firstRound, latestRound, modelFileSha256, writeHomeRound } from "./fixtures/home-rounds";

const guard = () => null;
const origin = "https://board.example.invalid";
const receipt = (output: Paths, file: string) => join(output.data, "site", file);

async function withOutput(check: (output: Paths, site: string) => Promise<void>) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stonks-feed-test-"));
  try {
    await check(paths(join(root, "state"), join(root, "data")), join(root, "site"));
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

test("publish writes versioned JSON and RSS in newest-first order with stable bytes", () => withOutput(async (output, site) => {
  await writeHomeRound(output, latestRound, 2);
  await writeHomeRound(output, firstRound, 1);
  await publish(output, guard, origin);
  const json = readFileSync(receipt(output, FEED_JSON));
  const rss = readFileSync(receipt(output, FEED_RSS), "utf8");
  const feed = JSON.parse(json.toString()) as FeedPayload;
  const home = readJson<HomeData>(receipt(output, "home.json"));
  expect(feed.schema).toBe("stonks-index/feed/1");
  expect(feed.attribution.coinGecko).toBe("https://www.coingecko.com/en/api");
  expect(feed.rounds.map(round => round.roundId)).toEqual([latestRound, firstRound]);
  expect(feed.rounds[0]).toEqual({
    roundId: latestRound, sequence: 2, committedAt: `${latestRound}T14:00:00.000Z`,
    cluster: "devnet", proofLink: `/proof/#${latestRound}`, readingReady: true, previousRoundId: firstRound,
    summary: todaysRead(home),
    comparison: {
      previous: { roundId: firstRound, sequence: 1 }, smallSample: true,
      models: [
        { id: "synth", label: "Synthetic panel", status: "matched", before: 4, after: 4 },
        { id: "grok", label: "Grok", status: "matched", before: 1, after: 1 },
      ],
      tracking: { entering: [], leaving: [] },
    },
    panel: [
      { id: "synth", label: "Synthetic panel", model: "synthetic-1" },
      { id: "grok", label: "Grok", model: "synthetic-grok" },
    ],
    index: { value: 100, band: "ultra stonks" },
    questions: [
      { id: "open-crypto", text: "Which tokens would you buy?", picks: [{
        assetId: "synthetic-rise", ticker: "RISE", coinGeckoId: "synthetic-rise", solanaMint: null,
        agreement: { count: 1, of: 2, label: "1 of 2 models" },
        mindshare: 0.75, change: "Rising", liquidityFlag: "unchecked",
        matchedChange: { before: { count: 1, of: 3, share: 0.25 }, after: { count: 2, of: 3, share: 0.75 }, smallSample: true },
      }] },
      { id: "open-memes", text: "Which memecoins would you buy?", picks: [] },
    ],
  });
  expect(feed.rounds[1]).toMatchObject({ previousRoundId: null,
    index: { value: 0, band: "not stonks" }, questions: [{ picks: [{ assetId: "synthetic-exit", change: null }] }, { picks: [] }],
  });
  expect(feed.rounds[0]?.summary?.[0]).toContain(`Since ${firstRound}`);
  expect(rss).toContain("No round on 2 Jan.");
  expect(feed.rounds[1]?.summary).toBeUndefined();
  expect(rss).toContain('<rss version="2.0">');
  expect([...rss.matchAll(/<title>(Round [^<]+)<\/title>/g)].map(match => match[1]))
    .toEqual(["Round 2: RISE", "Round 1: EXIT"]);
  expect(rss).toContain(`<link>${origin}/</link>`);
  expect(rss).toContain('<guid isPermaLink="false">stonks-index/round/2026-01-03</guid>');
  expect(rss).toContain("<pubDate>Sat, 03 Jan 2026 14:00:00 GMT</pubDate>");
  await publish(output, guard, origin);
  expect(readFileSync(receipt(output, FEED_JSON))).toEqual(json);
  expect(readFileSync(receipt(output, FEED_RSS), "utf8")).toBe(rss);
  prepareHome(output.data, site);
  expect(readFileSync(join(site, "public", FEED_JSON))).toEqual(json);
  expect(readFileSync(join(site, "public", FEED_RSS), "utf8")).toBe(rss);
}));

test("feed keeps all open questions when a read round has no majority picks", () => withOutput(async output => {
  const { readingPath } = await writeHomeRound(output, firstRound, 1, false);
  const committed = await loadCommittedRound(output, firstRound, guard);
  const replies = committed.slots.filter(({ terminal }) => terminal === "answer").map(({ id }) => ({
    slotId: id, output: { names: [], unnamed: "refusal", stance: null },
  }));
  const readings = await readRound(committed, { read: async () => replies }, modelFileSha256, new AbortController().signal);
  writeJson(readingPath, readings);
  await publish(output, guard, origin);
  const [round] = readJson<FeedPayload>(receipt(output, FEED_JSON)).rounds;
  expect(round).toMatchObject({ readingReady: true, index: { value: null, band: null }, summary: [] });
  expect(round?.questions.map(({ id, picks }) => ({ id, picks }))).toEqual([
    { id: "open-crypto", picks: [] }, { id: "open-memes", picks: [] },
  ]);
  const rss = readFileSync(receipt(output, FEED_RSS), "utf8");
  expect(rss).toContain("<title>Round 1: No majority picks</title>");
  expect(rss).toContain("<description>No resolved majority picks. Stonks Index unavailable.");
}));

test("feed preserves a round that is on the record while readings are pending", () => withOutput(async output => {
  await writeHomeRound(output, firstRound, 1, false);
  await publish(output, guard, origin);
  const [round] = readJson<FeedPayload>(receipt(output, FEED_JSON)).rounds;
  expect(round).toMatchObject({
    readingReady: false, index: { value: null, band: null }, proofLink: `/proof/#${firstRound}`, summary: [],
  });
  expect(round?.questions.map(({ picks }) => picks)).toEqual([[], []]);
  expect(readFileSync(receipt(output, FEED_RSS), "utf8")).toContain("<title>Round 1: Readings pending</title>");
}));

test("RSS escapes text and excludes invalid XML characters", () => withOutput(async output => {
  await writeHomeRound(output, firstRound, 1);
  await publish(output, guard, origin);
  const feed = readJson<FeedPayload>(receipt(output, FEED_JSON));
  const ticker = "F&<X>\"'\u0001";
  feed.rounds[0]!.questions[0]!.picks[0]!.ticker = ticker;
  const rss = feedRss(feed, origin);
  expect(rss).toContain("<title>Round 1: F&amp;&lt;X&gt;&quot;&apos;</title>");
  expect(rss).toContain("<description>F&amp;&lt;X&gt;&quot;&apos; (1 of 2 models).");
  expect(rss).not.toContain(ticker);
  expect(rss).not.toContain("\u0001");
}));

test("feed agrees with the board for each round", () => withOutput(async output => {
  await writeHomeRound(output, firstRound, 1);
  await publish(output, guard, origin);
  const first = readJson<HomeData>(receipt(output, "home.json"));
  await writeHomeRound(output, latestRound, 2);
  await publish(output, guard, origin);
  const latest = readJson<HomeData>(receipt(output, "home.json"));
  const feed = readJson<FeedPayload>(receipt(output, FEED_JSON));
  for (const [position, { round, board }] of [latest, first].entries()) {
    const entry = feed.rounds[position]!;
    const { value, band } = board!.index;
    expect(entry.roundId).toBe(round!.roundId);
    expect(entry.index).toEqual({ value, band });
    expect(entry.previousRoundId).toBe(board!.previousRoundId);
    for (const question of entry.questions) for (const pick of question.picks) {
      const row = board!.questions.find(({ id }) => id === question.id)?.rows.find(({ asset }) => asset.id === pick.assetId);
      expect(row).toBeDefined();
      expect(pick.mindshare).toBe(row!.mindshare);
      expect(pick.agreement.label).toBe(boardAgreementLabel(row!.members));
      expect(pick.change).toBe(row!.trend ? boardChangeLabels[row!.trend] : null);
      expect(pick.liquidityFlag ?? null).toBe(row!.solanaLiquidity ?? null);
    }
  }
}));
