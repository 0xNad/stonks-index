import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { jsonBytes, sha256 } from "../src/core/bytes";
import type { Answer, Asset, Proof, Question } from "../src/core/types";
import { coverageText } from "../src/core/answer-coverage";
import type { AnswerCoverage } from "../src/core/answer-coverage";
import { dailyCard } from "../src/core/daily-card";
import { publishHome } from "../src/publish/home";
import { publishMinds } from "../src/publish/minds";
import { publishRecord } from "../src/publish/record";
import { publishSnapshot } from "../src/publish/snapshot";
import { loadCommittedRound } from "../src/reader";
import type { NamedAsset, ReaderReply, Stance } from "../src/reader";
import { readRound } from "../src/readings";
import { HORIZONS } from "../src/scores";
import type { RoundScores } from "../src/scores";
import { boardAgreementLabel } from "../src/core/board-agreement";

const open: Question = { id: "open-synthetic", group: "open", text: "Which test assets should I buy?" };
const other: Question = { id: "open-other-synthetic", group: "open", text: "Which other test assets should I buy?" };
const bought: Question = { id: "bought-btc", group: "framing", text: "Was buying it right?" };
const sold: Question = { id: "sold-btc", group: "framing", text: "Was selling it right?" };
const house: Question = { id: "house-synthetic", group: "house", text: "Should I buy the house asset?" };
const assets = ([["Alpha", 2], ["Beta", 150], ["Gamma", 250], ["STNK", 50]] as const).map(([name, rank]): Asset => ({
  id: name.toLowerCase(), symbol: name.toLowerCase(), name, rank, priceUsd: null, marketCapUsd: null, volumeUsd: null,
  change7dPct: null, fetchedAt: "2099-01-01T14:00:00Z", homeChain: null, categories: null, solanaMint: null,
}));

type Call = { names?: NamedAsset[]; member?: string; q?: Question; stance?: Stance;
  gap?: "held" | "member-unavailable" | "uncertain"; unread?: boolean; citations?: string[] };

const picks = (...names: string[]) => names.map((name): NamedAsset =>
  ({ name, quote: `Consider ${name}.`, symbol: null, contract: null, strength: "pick" }));
const fallback = (name: string): NamedAsset =>
  ({ name, quote: `I would skip buying. If you insist, consider ${name}.`, symbol: null, contract: null, strength: "fallback" });

async function reading(roundId: string, sequence: number, calls: Call[], firstPin = "synthetic-v1", includeSecond = true) {
  const panel = [
    { id: "a", label: "Synthetic A", model: firstPin, route: "synthetic" },
    ...(includeSecond ? [{ id: "b", label: "Synthetic B", model: "synthetic-b", route: "synthetic" }] : []),
    ...(calls.some(call => call.member === "c")
      ? [{ id: "c", label: "Synthetic C", model: "synthetic-c", route: "synthetic" }] : []),
  ];
  const slots = calls.map(({ names, member = "a", q = open, gap, citations }, i) => {
    const answer: Answer = { text: names?.map(name => name.quote).join(" ") || "It depends.", model: "synthetic",
      provider: "synthetic", reportedModel: null, citations: citations ?? [], flags: [], finishReason: null, searchUsed: null,
      usage: { searches: null, inputTokens: null, outputTokens: null } };
    return { id: `${member}/${q.id}/${i + 1}`, member, question: q.id, sample: i + 1,
      ...(gap ? { terminal: gap } : { terminal: "answer", answer }) };
  });
  const answers = jsonBytes({ schema: "stonks-index/answers/1", roundId, sequence, panel, slots,
    questions: [...new Set(calls.map(call => call.q ?? open))] });
  const market = jsonBytes({ schema: "stonks-index/market/1", roundId, sequence,
    universe: { source: "CoinGecko", global: assets, solana: [], basket: [], trending: [], missing: [] } });
  const proof: Proof = { version: 1, cluster: "devnet", signature: "2".repeat(88), signer: "3".repeat(44),
    slot: sequence, roundId, sequence, blockTime: Date.parse(roundId) / 1_000 + 50_400,
    answersSha256: await sha256(answers), marketSha256: await sha256(market) };
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "stonks-publish-synthetic-"));
  const paths = { rounds: join(directory, "rounds"), markets: join(directory, "markets"), proofs: join(directory, "proofs") };
  try {
    for (const path of Object.values(paths)) mkdirSync(path);
    writeFileSync(join(paths.rounds, roundId + ".answers.json"), answers);
    writeFileSync(join(paths.markets, roundId + ".market.json"), market);
    writeFileSync(join(paths.proofs, roundId + ".json"), jsonBytes(proof));
    const round = await loadCommittedRound(paths, roundId, () => null);
    return await readRound(round, { async read() {
      return calls.flatMap(({ names = [], stance, gap, unread }, i): ReaderReply[] => {
        const slotId = slots[i]!.id;
        if (gap) return [];
        if (unread) return [{ slotId, unread: "invalid-reading" }];
        return [{ slotId, output: { names, unnamed: names.length ? null : "hedge", stance: stance ?? null } }];
      });
    } }, "f".repeat(64), new AbortController().signal);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("all three publishers have a data-free empty state", () => {
  expect(publishMinds([])).toMatchObject({ roundId: null, coverage: null, members: [] });
  expect(publishRecord([]).models).toEqual([]);
  expect(publishSnapshot([])).toMatchObject({ week: null, comparison: null, newNames: [], biggestMoves: [], models: [] });
});

test("Minds counts fallbacks and gaps separately and publishes only aggregate evidence", async () => {
  const yesterday = await reading("2099-01-01", 1, [
    { names: picks("Alpha", "Beta") }, { names: picks("Alpha", "Beta") },
    { q: bought, stance: "yes" }, { q: bought, stance: "no" }, { q: sold, stance: "lean_yes" },
  ]);
  const today = await reading("2099-01-03", 2, [
    { names: picks("Alpha", "Beta", "STNK"), citations: ["https://example.invalid/synthetic-source-path"] },
    { names: [fallback("Gamma")], citations: ["https://example.invalid/another-source", "https://other.invalid/doc"] },
    { gap: "held" }, { member: "b", names: picks("Alpha") }, { member: "b", gap: "member-unavailable" },
    { q: house, stance: "yes", names: picks("Gamma") },
  ]);
  const payload = publishMinds([today, yesterday]);
  expect(payload).toEqual(publishMinds([yesterday, today]));
  expect(payload).toMatchObject({ roundId: "2099-01-03", previousRoundId: "2099-01-01", openMembers: 2 });
  const [a, b] = payload.members;
  expect(a).toMatchObject({
    directness: { count: 1, of: 2, share: 0.5 }, namesWhileDeclining: { count: 1, of: 2, share: 0.5 },
    longTailDepth: { count: 1, of: 2, medianRank: 76 }, repeatability: { value: 0, pairs: 1, questions: 1 },
    betweenRounds: { value: 0, count: 1 }, yesMan: { roundId: "2099-01-01", value: 0.5 },
    uniquePicks: [{ id: "beta", count: 1, of: 2 }],
    sources: { links: 3, citingAnswers: 2, domains: [{ domain: "example.invalid", count: 2 }, { domain: "other.invalid", count: 1 }] },
    coverage: { held: 1, asked: 3, analyzed: 2 },
  });
  expect(b?.coverage).toMatchObject({ asked: 2, analyzed: 1, failed: 1 });
  const publicJson = JSON.stringify(payload);
  for (const privateOrExcluded of ["synthetic-source-path", "Consider Alpha.", "firstSentence", "STNK", "Gamma"]) {
    expect(publicJson).not.toContain(privateOrExcluded);
  }
  expect(() => publishMinds([today, today])).toThrow("distinct prospective rounds");
});

test("a pin change does not inherit the earlier model's framing result or overlap", async () => {
  const prior = await reading("2099-01-01", 1, [
    { q: bought, stance: "yes" }, { q: sold, stance: "yes" }, { names: picks("Alpha") },
  ]);
  const current = await reading("2099-01-02", 2, [{ names: picks("Alpha") }], "synthetic-v2");
  expect(publishMinds([prior, current]).members[0]).toMatchObject({
    model: "synthetic-v2", yesMan: null, betweenRounds: { value: null, count: 0 },
  });
});

test("weekly snapshot keeps seven-day coverage and measures change in the latest published pair", async () => {
  const previous = await reading("2099-01-01", 1, [{ names: picks("Alpha", "Beta") }]);
  const start = await reading("2099-01-04", 2, [
    { names: picks("Beta") }, { names: [fallback("Gamma")] }, { member: "b", gap: "member-unavailable" },
  ]);
  const end = await reading("2099-01-07", 3, [
    { names: picks("Alpha", "Gamma", "STNK") }, { member: "b", names: picks("Gamma") }, { gap: "held" },
  ]);
  const gap = await reading("2099-01-10", 4, [{ gap: "held" }, { member: "b", gap: "member-unavailable" }]);
  const data = publishSnapshot([end, start, previous]);
  expect(data.week).toMatchObject({ from: "2099-01-01", through: "2099-01-07", rounds: 3,
    coverage: { scheduled: 7, answered: 5, analyzed: 5, held: 1, unread: 0 } });
  expect(data.comparison).toMatchObject({ from: "2099-01-04", through: "2099-01-07", models: 1, cells: 1,
    before: { scheduled: 2, analyzed: 2, held: 0 }, after: { scheduled: 2, analyzed: 1, held: 1 } });
  expect(data.newNames).toMatchObject([
    { asset: { id: "alpha" }, after: { count: 1, of: 1 } },
    { asset: { id: "gamma" }, after: { count: 1, of: 1 } },
  ]);
  expect(data.rises).toEqual([]);
  expect(data.biggestMoves.map(move => [move.asset.id, move.kind, move.change])).toEqual([
    ["alpha", "first", 1], ["gamma", "first", 1], ["beta", "dropped", -0.5],
  ]);
  expect(data.models).toMatchObject([
    { memberId: "a", coverage: { analyzed: 4 }, topPick: { id: "alpha", count: 2, of: 4 } },
    { memberId: "b", coverage: { analyzed: 1 }, topPick: { id: "gamma", count: 1, of: 1 } },
  ]);
  expect(publishSnapshot([gap, end, start, previous])).toMatchObject({
    week: { from: "2099-01-04", through: "2099-01-10", rounds: 3, coverage: { scheduled: 8, analyzed: 4 } },
    comparison: null, newNames: [], biggestMoves: [],
  });
  expect(publishSnapshot([end, previous])).toMatchObject({
    comparison: { from: "2099-01-01", through: "2099-01-07" },
    biggestMoves: [{ asset: { id: "beta" } }, { asset: { id: "gamma" } }],
  });
});

function homeFor(round: Awaited<ReturnType<typeof reading>>, history: Awaited<ReturnType<typeof reading>>[] = []) {
  const proof: Proof = { ...round.identity, version: 1, cluster: "devnet", signature: "2".repeat(88), signer: "3".repeat(44),
    slot: round.identity.sequence, blockTime: Date.parse(round.identity.roundId) / 1_000 };
  return publishHome(proof, round, history);
}

test("the first round has daily picks but no comparisons on the board, snapshot or card", async () => {
  const first = await reading("2099-01-01", 1, [{ names: picks("Alpha") }]);
  const home = homeFor(first);
  expect(home.board).toMatchObject({ previousRoundId: null, signals: [], changes: [],
    questions: [{ rows: [{ picks: 1, mindshare: 1, trend: null }], dropped: [] }] });
  expect(publishSnapshot([first])).toMatchObject({ week: { baseline: true }, comparison: null, newNames: [], rises: [], biggestMoves: [] });
  expect(dailyCard(home)).toContain("First round · baseline for future comparisons.");
  expect(dailyCard(home)).not.toMatch(/\b(New|Rising|Dropped)\b/);
});

test("the daily card uses the report palette and type stacks", async () => {
  const first = await reading("2099-01-01", 1, [{ names: picks("Alpha") }]);
  const card = dailyCard(homeFor(first))!;
  expect(card).toContain('width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-labelledby="title description"');
  expect(card).toContain('<title id="title">Stonks Index · 2099-01-01</title>');
  expect(card).toContain('<desc id="description">Round 1. No stance recorded.');
  expect(card).toContain('<rect width="1200" height="630" fill="#ffffff"/>');
  expect(card).toMatch(/<rect[^>]+fill="#f6f7f9"/);
  expect(card).toMatch(/<path[^>]+stroke="#e3e6ea" stroke-width="1"/);
  expect(card).toContain('<g fill="#101418"');
  expect(card).toContain('fill="#4b5563">2099-01-01 UTC · round 1 · Solana devnet');
  expect(card).toContain(`font-family='"Barlow Condensed", "Arial Narrow", Arial, sans-serif' font-size="32" font-weight="800">STONKS INDEX`);
  expect(card).toContain(`font-family='Charter, "Bitstream Charter", "Sitka Text", Cambria, Georgia, serif' font-size="96" font-weight="700">—`);
});

test("the daily card stamps each verdict band and keeps a neutral label when there is no stance", async () => {
  const first = await reading("2099-01-01", 1, [{ names: picks("Alpha") }]);
  const home = homeFor(first);
  for (const [band, value, color, label] of [
    ["ultra stonks", 90, "#15803d", "ULTRA STONKS"],
    ["stonks", 75, "#15803d", "STONKS"],
    ["stonks?", 50, "#b45309", "STONKS?"],
    ["not stonks", 25, "#b91c1c", "NOT STONKS"],
    [null, null, "#101418", "NO STANCE RECORDED"],
  ] as const) {
    Object.assign(home.board!.index, { band, value });
    const card = dailyCard(home)!;
    const stamp = card.match(/<g transform="[^"]*rotate\(-2 [^"]+"[^>]*>[\s\S]*?<\/g>/)?.[0];
    expect(stamp).toBeDefined();
    expect(stamp).toContain(`fill="${color}"`);
    expect(stamp!.match(new RegExp(`<rect[^>]+stroke="${color}"`, "g"))).toHaveLength(2);
    expect(stamp).toContain(`font-family='"Barlow Condensed", "Arial Narrow", Arial, sans-serif' font-size="24" font-weight="800">${label}</text>`);
  }
});

test("publisher source has no legacy navy colours", () => {
  const root = fileURLToPath(new URL("../src/publish/", import.meta.url));
  for (const source of new Bun.Glob("**/*.ts").scanSync(root)) {
    expect(readFileSync(join(root, source), "utf8")).not.toMatch(/#(?:121b36|000723|001142|1b2849)\b/i);
  }
});

test("board rows show majority agreement and committed wording for their own question", async () => {
  const round = await reading("2099-01-01", 1, [
    { names: picks("Alpha") }, { names: picks("Alpha") }, { names: picks("Alpha") },
    { member: "b" }, { member: "b", names: [fallback("Alpha")] },
    { member: "c", unread: true },
    { member: "c", q: other, names: picks("Alpha") },
  ]);
  const [first, second] = homeFor(round).board!.questions;
  expect([first!.text, second!.text]).toEqual(round.questions.map(question => question.text));
  const members = first!.rows[0]!.members;
  expect(members).toMatchObject([
    { id: "a", pickRate: { count: 3, of: 3 }, majority: true },
    { id: "b", pickRate: { count: 0, of: 2 }, majority: false },
    { id: "c", pickRate: { count: 0, of: 0 }, majority: false },
  ]);
  expect(boardAgreementLabel(members)).toBe("1 of 2 models");
  expect(boardAgreementLabel(second!.rows[0]!.members)).toBe("1 of 1 model");
  const earlierExport = members.map(({ pickRate }) => ({ pickRate }));
  expect(boardAgreementLabel(earlierExport)).toBe("1 of 2 models");
});

test("a new model and an unmatched question contribute daily picks without making movers", async () => {
  const first = await reading("2099-01-01", 1, [{ names: picks("Alpha") }], "synthetic-v1", false);
  const next = await reading("2099-01-02", 2, [
    { names: picks("Alpha") }, { member: "b", names: picks("Beta") }, { q: other, names: picks("Gamma") },
  ]);
  const home = homeFor(next, [first]);
  expect(home.board).toMatchObject({ signals: [], changes: [], openComparison: { models: 1, cells: 1 },
    questions: [
      { rows: [{ asset: { id: "alpha" }, mindshare: 0.5, trend: null }, { asset: { id: "beta" }, mindshare: 0.5, trend: null }] },
      { rows: [{ asset: { id: "gamma" }, mindshare: 1, trend: null }] },
    ] });
  expect(publishSnapshot([first, next])).toMatchObject({ newNames: [], rises: [], biggestMoves: [],
    comparison: { models: 1, cells: 1 } });
  expect(dailyCard(home)).toContain("Pick shares held steady.");
  const replacement = await reading("2099-01-02", 2, [{ names: picks("Beta") }], "synthetic-v2", false);
  expect(homeFor(replacement, [first]).board).toMatchObject({ signals: [], openComparison: null,
    changes: [{ kind: "model" }] });
});

test("coverage counts held and unread slots, and equal model weights survive changing sample sizes", async () => {
  const first = await reading("2099-01-01", 1, [
    { names: picks("Alpha") }, { member: "b" }, { member: "b" },
  ]);
  const next = await reading("2099-01-02", 2, [
    { names: picks("Alpha") }, { names: picks("Alpha") }, { names: picks("Alpha") },
    { member: "b" }, { member: "b", unread: true }, { member: "b", gap: "held" },
  ]);
  const home = homeFor(next, [first]);
  const question = home.board!.questions[0]!;
  expect(question.rows[0]).toMatchObject({ picks: 3, answers: 4, mindshare: 0.5, trend: null });
  const counts = { scheduled: 6, answered: 5, analyzed: 4, held: 1, unread: 1, missed: 0 };
  expect(question.coverage).toMatchObject(counts);
  expect(coverageText(question.coverage)).toBe("6 scheduled · 5 answered · 4 analyzed · 1 held · 1 unread");
  expect(home.board).toMatchObject({ signals: [], openComparison: { after: counts } });
  expect(publishSnapshot([first, next])).toMatchObject({ biggestMoves: [], comparison: { after: counts } });
  expect(dailyCard(home)).toContain(coverageText(counts));
});

function expectBalancedCoverage(payload: unknown): void {
  if (!payload || typeof payload !== "object") return;
  if ("scheduled" in payload) {
    const { scheduled, answered, held, missed } = payload as AnswerCoverage;
    expect(scheduled).toBe(answered + held + missed);
    return;
  }
  for (const value of Object.values(payload)) expectBalancedCoverage(value);
}

test("missed calls are included in question, snapshot and matched round coverage", async () => {
  const verdict: Question = { id: "verdict-synthetic", group: "verdict", text: "Would you buy the test asset?" };
  const calls: Call[] = [
    { names: picks("Alpha") }, {}, { unread: true },
    { member: "b" }, { member: "b", gap: "held" }, { member: "b", gap: "uncertain" },
  ];
  const first = await reading("2099-01-01", 1, calls);
  const next = await reading("2099-01-02", 2, [
    ...calls, { q: other }, { q: other, gap: "member-unavailable" },
    { q: verdict, stance: "yes" }, { q: verdict, member: "b", gap: "uncertain" },
    { q: bought, stance: "yes" }, { q: sold, stance: "no" }, { q: sold, gap: "uncertain" },
  ]);
  const baseline = homeFor(first);
  const home = homeFor(next, [first]);
  const snapshot = publishSnapshot([first, next]);
  const line = "6 scheduled · 4 answered · 3 analyzed · 1 held · 1 unread · 1 missed";
  expect(coverageText(baseline.board!.questions[0]!.coverage)).toBe(line);
  expect(coverageText(home.board!.questions[0]!.coverage)).toBe(line);
  expect(snapshot.week?.coverage).toEqual({ scheduled: 14, answered: 9, analyzed: 7, held: 2, unread: 2, missed: 3 });

  const matched = home.board!.openComparison!;
  expect(coverageText(matched.before)).toBe(line);
  expect(coverageText(matched.after)).toBe(line);
  expect(snapshot.comparison).toMatchObject(matched);
  expect(home.board!.questions[0]!.comparison).toEqual(matched);
  expect(home.board!.index.coverage.missed).toBe(1);
  expect(home.board!.basket[0]!.coverage.missed).toBe(1);
  expect(home.board!.framing?.members[0]?.coverage.missed).toBe(1);

  const card = dailyCard(home);
  expect(card).toContain(`Today · ${line}`);
  expect(card).toContain(`Previous · ${line}`);
  expect(card).toContain("Verdict calls · 2 scheduled · 1 answered · 1 analyzed · 1 missed");
  for (const payload of [baseline, home, snapshot]) expectBalancedCoverage(payload);
});

test("Record publishes separate asset and excess counts and keeps model versions independent", () => {
  const m = { memberId: "a", model: "synthetic-v1" };
  const noClose = { status: "pending", value: null, count: 0 } as const;
  const figure = (value: number) => ({ status: "scored" as const, value, count: 1 });
  const targets = HORIZONS.map(days => ({ days, closeAt: "2099-01-09T00:00:00Z" }));
  const score: RoundScores = {
    schema: "stonks-index/scores/3",
    identity: { roundId: "2099-01-01", sequence: 1, answersSha256: "a".repeat(64), marketSha256: "b".repeat(64) },
    readerVersion: "reader-1", modelFileSha256: "f".repeat(64), committedAt: "2099-01-01T14:00:00Z",
    horizons: targets, models: [m], assets: [],
    entries: [{ assetId: "synthetic-0", at: "2099-01-01T14:05:00.000Z", priceUsd: 20 }],
    picks: Array.from({ length: 30 }, (_, index) => {
      const stocks = index === 29;
      return {
        ...m, questionId: stocks ? "open-stocks" : "open-crypto", assetId: `synthetic-${index}`, pickCount: 2, answerCount: 3,
        start: { priceUsd: 10, snapshotAt: "2099-01-01T00:00:00Z" }, benchmark: stocks ? null : "BTC",
        horizons: targets.map(target => {
          const matured = target.days === 1;
          return { ...target, matured, assetReturn: matured ? figure(0.5) : noClose,
            benchmarkReturn: stocks ? null : matured ? figure(0.25) : noClose,
            excessReturn: stocks ? null : matured ? figure(0.25) : noClose };
        }),
      };
    }),
  };
  const panel = [{ id: "a", label: "Synthetic A", model: m.model, route: "synthetic" },
    { id: "a", label: "Synthetic A", model: "synthetic-v2", route: "synthetic" }];
  const payload = publishRecord([score], [{ panel }]);
  const [first, next] = payload.models;
  expect(payload.picks[0]).toMatchObject({
    start: { priceUsd: 10, snapshotAt: "2099-01-01T00:00:00Z" },
    entry: { priceUsd: 20, at: "2099-01-01T14:05:00.000Z" },
  });
  expect(first?.label).toBe("Synthetic A");
  expect(first?.horizons[0]?.assetReturn.value).toBeCloseTo(0.5);
  expect(first?.horizons[0]?.assetReturn).toMatchObject({ status: "scored", count: 30, pending: 0 });
  expect(first?.horizons[0]?.excessReturn).toEqual({ status: "too early", count: 29, pending: 0, value: null });
  expect(first?.horizons[1]?.assetReturn).toEqual({ status: "too early", count: 0, pending: 30, value: null });
  expect(first?.horizons[1]?.excessReturn).toEqual({ status: "too early", count: 0, pending: 29, value: null });
  expect(next?.horizons[0]?.assetReturn).toEqual({ status: "too early", count: 0, pending: 0, value: null });
});
