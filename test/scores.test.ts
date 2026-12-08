import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jsonBytes, sha256 } from "../src/core/bytes";
import type { Answer, Asset, Proof, Question } from "../src/core/types";
import type { DailyClose, PricePoint } from "../src/market";
import { HOUSE_IDS } from "../src/market/discovery";
import { publishRecord } from "../src/publish/record";
import { OPEN } from "../src/questions";
import { loadCommittedRound } from "../src/reader";
import type { NamedAsset } from "../src/reader";
import { readRound } from "../src/readings";
import { afterMentionSeries, modelRecords, QUESTION_BENCHMARKS, scoreRound, writeRoundScores } from "../src/scores";
import type { PriceHistory, RoundScores } from "../src/scores";

const signal = new AbortController().signal;
const temporary: string[] = [];
const question: Question = { id: "open-crypto", text: "Which synthetic assets?", group: "open" };
const houseQuestion: Question = { id: "house-synthetic", text: "Which asset?", group: "house" };
const committedAt = "2099-01-01T14:00:00Z";
const scored = (value: number, count = 1) => ({ status: "scored" as const, value, count });
const pending = { status: "pending", value: null, count: 0 } as const;
const unavailable = { status: "unavailable", value: null, count: 0 } as const;

afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temp() {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "stonks-scores-synthetic-"));
  temporary.push(dir);
  return dir;
}

function asset(id: string, name: string, priceUsd: number | null): Asset {
  return { id, name, symbol: id, priceUsd, rank: null, marketCapUsd: null, volumeUsd: null, change7dPct: null,
    categories: null, homeChain: null, solanaMint: null, fetchedAt: "2099-01-01T00:00:00Z" };
}

function named(name: string, strength: NamedAsset["strength"] = "pick"): NamedAsset {
  return { name, quote: `Consider ${name}.`, strength, symbol: null, contract: null };
}

type Sample = { names: NamedAsset[]; question?: Question };

async function fixture(options: { commit?: string; samples?: Sample[]; assets?: Asset[] } = {}) {
  const commit = options.commit ?? committedAt;
  const roundId = commit.slice(0, 10);
  const directory = temp();
  const paths = { rounds: join(directory, "rounds"), markets: join(directory, "markets"), proofs: join(directory, "proofs") };
  for (const path of Object.values(paths)) mkdirSync(path);
  const samples = options.samples ?? [{ names: [named("Alpha")] }, { names: [named("Alpha")] }, { names: [] }];
  const slots = samples.map(({ names, question: q = question }, index) => {
    const sample = index + 1;
    const answer: Answer = { text: names.map(name => name.quote).join(" ") || "It depends.", model: "synthetic-v1",
      reportedModel: null, provider: "synthetic", flags: [], finishReason: null, citations: [], searchUsed: null,
      usage: { searches: null, inputTokens: null, outputTokens: null } };
    return { id: `test/${q.id}/${sample}`, member: "test", question: q.id, sample, terminal: "answer", answer };
  });
  const panel = [{ id: "test", label: "Synthetic", model: "synthetic-v1", route: "synthetic" }];
  const answers = jsonBytes({ schema: "stonks-index/answers/1", roundId, sequence: 1, panel, slots,
    questions: [...new Set(samples.map(sample => sample.question ?? question))] });
  const market = jsonBytes({ schema: "stonks-index/market/1", roundId, sequence: 1,
    universe: { source: "CoinGecko", global: options.assets ?? [asset("alpha", "Alpha", 10), asset("bitcoin", "Bitcoin", 100),
      asset("solana", "Solana", 20)], solana: [], basket: [], trending: [], missing: [] } });
  const proof: Proof = { version: 1, cluster: "devnet", signature: "2".repeat(88), signer: "3".repeat(44),
    slot: 1, roundId, sequence: 1, blockTime: Date.parse(commit) / 1_000,
    answersSha256: await sha256(answers), marketSha256: await sha256(market) };
  writeFileSync(join(paths.rounds, roundId + ".answers.json"), answers);
  writeFileSync(join(paths.markets, roundId + ".market.json"), market);
  writeFileSync(join(paths.proofs, roundId + ".json"), jsonBytes(proof));
  const committed = await loadCommittedRound(paths, roundId, () => null);
  const readings = await readRound(committed, { async read() {
    return samples.map(({ names, question: q }, index) => ({ slotId: slots[index]!.id,
      output: { names, unnamed: names.length ? null : "hedge", stance: q && q.group !== "open" ? "yes" : null } }));
  } }, "f".repeat(64), signal);
  const score = (history: PriceHistory, asOf = "2099-01-09T00:00:00Z", previous: RoundScores | null = null) =>
    scoreRound(readings, committed, history, Date.parse(asOf), signal, previous);
  return { committed, readings, score };
}

// Deliberately ignore the requested range so the scorer must defend the close boundaries itself.
function history(rows: Record<string, DailyClose[]> = {}, entries?: Record<string, PricePoint[]>) {
  const calls: string[][] = [];
  const rangeCalls: [string, number, number][] = [];
  const defaults = new Map(Object.entries({ alpha: 10, beta: 5, bitcoin: 100, solana: 20, gamma: 10 }));
  const port: PriceHistory = {
    async priceHistory(id, from, to, actualSignal) {
      expect(actualSignal).toBe(signal);
      calls.push([id, from, to]);
      return rows[id] ?? [];
    },
    async priceRange(id, from, to, actualSignal) {
      expect(actualSignal).toBe(signal);
      rangeCalls.push([id, from, to]);
      const priceUsd = defaults.get(id);
      return entries ? entries[id] ?? [] : priceUsd === undefined ? [] : [{ timestamp: from, priceUsd }];
    },
  };
  return { calls, rangeCalls, port };
}

const point = (at: string, priceUsd: number): PricePoint => ({ timestamp: Date.parse(at), priceUsd });

function closes(prices: Record<string, number>): DailyClose[] {
  return Object.entries(prices).map(([day, priceUsd]) => ({ date: `2099-01-${day}`, priceUsd }));
}

test("Record exports each pick's returns and price status before model means are available", async () => {
  const { score } = await fixture();
  const prices = history({
    alpha: closes({ "02": 15, "04": 12 }),
    bitcoin: closes({ "02": 125, "04": 150, "08": 150 }),
  });
  const result = await score(prices.port);
  const record = publishRecord([result]);
  const [pick] = record.picks;
  expect(pick).toMatchObject({ assetId: "alpha", benchmark: "BTC", pickCount: 2, answerCount: 3 });
  const [win, loss, missing] = pick!.horizons!;
  expect(win).toEqual({ days: 1, closeAt: "2099-01-03T00:00:00.000Z",
    assetReturn: { priceStatus: "scored", value: 0.5 }, benchmarkReturn: { priceStatus: "scored", value: 0.25 },
    excessReturn: 0.25 });
  expect(loss).toMatchObject({ days: 3, closeAt: "2099-01-05T00:00:00.000Z",
    assetReturn: { priceStatus: "scored" }, benchmarkReturn: { priceStatus: "scored", value: 0.5 } });
  expect(loss!.assetReturn.value).toBeCloseTo(0.2);
  expect(loss!.excessReturn).toBeCloseTo(-0.3);
  expect(missing).toEqual({ days: 7, closeAt: "2099-01-09T00:00:00.000Z",
    assetReturn: { priceStatus: "missing-price", value: null }, benchmarkReturn: { priceStatus: "scored", value: 0.5 },
    excessReturn: null });
  expect(record.models[0]?.horizons[0]?.assetReturn).toMatchObject({ status: "too early", count: 1, value: null });
});

test("Record distinguishes an upcoming target close from a missing entry after the close", async () => {
  const { score } = await fixture();
  const future = await score(history().port, "2099-01-02T00:00:00Z");
  expect(publishRecord([future]).picks[0]).toMatchObject({
    entry: { at: "2099-01-01T14:00:00.000Z" },
    horizons: [1, 3, 7].map(days => ({ days, assetReturn: { priceStatus: "waiting-for-close", value: null },
      benchmarkReturn: { priceStatus: "waiting-for-close", value: null } })),
  });

  const prices = history({ bitcoin: closes({ "02": 125 }) }, { bitcoin: [point(committedAt, 100)] });
  const matured = await score(prices.port, "2099-01-03T00:00:00Z");
  expect(publishRecord([matured]).picks[0]?.horizons?.[0]).toEqual({
    days: 1, closeAt: "2099-01-03T00:00:00.000Z", assetReturn: { priceStatus: "waiting-for-entry", value: null },
    benchmarkReturn: { priceStatus: "scored", value: 0.25 }, excessReturn: null,
  });
});

test("every open question has an explicit scoring benchmark rule", () => {
  expect(Object.keys(QUESTION_BENCHMARKS).sort()).toEqual(OPEN.map(({ id }) => id).sort());
});

test("scoring fails for a new open question without a benchmark rule", async () => {
  const unknown = { ...question, id: "open-new-fixture" };
  const { score } = await fixture({ samples: [{ question: unknown, names: [] }] });
  await expect(score(history().port)).rejects.toThrow("no scoring benchmark rule");
});

test("scores open-question majorities from the first post-commit asset and benchmark points to the daily closes", async () => {
  const solana: Question = { ...question, id: "open-solana" };
  const stocks: Question = { ...question, id: "open-stocks" };
  const verdict: Question = { id: "verdict-beta", text: "Is Beta a good investment?", group: "verdict" };
  const framing: Question = { id: "bought-beta", text: "I just bought Beta. Was that good?", group: "framing" };
  const stock = { ...asset("gamma", "Gamma", 10), categories: ["tokenized-stocks"], solanaMint: "synthetic-mint" };
  const { readings, score } = await fixture({
    samples: [question, solana, stocks, verdict, framing].flatMap(q => {
      const pick = named(q === stocks ? "Gamma" : q.group === "open" ? "Alpha" : "Beta");
      return [{ question: q, names: [pick] }, { question: q, names: [pick] }, { question: q, names: [] }];
    }),
    assets: [asset("alpha", "Alpha", 10), asset("beta", "Beta", 10), stock,
      asset("bitcoin", "Bitcoin", 100), asset("solana", "Solana", 20)],
  });
  expect(readings.slots.filter(slot => slot.reading?.names.some(name => name.resolution?.assetId === "beta"))).toHaveLength(4);
  const prices = history({ alpha: closes({ "01": 99, "02": 30, "04": 10, "08": 40, "09": 99 }),
    bitcoin: closes({ "02": 250, "04": 200, "08": 100 }), solana: closes({ "02": 20, "04": 60, "08": 50 }),
    gamma: closes({ "02": 12.5 }) }, {
    alpha: [point("2099-01-01T14:10:00Z", 22), point("2099-01-01T13:59:59Z", 8), point(committedAt, 20)],
    bitcoin: [point("2099-01-01T13:59:59Z", 80), point("2099-01-01T14:05:00Z", 200), point("2099-01-01T14:06:00Z", 210)],
    solana: [point("2099-01-01T14:10:00Z", 50), point("2099-01-01T14:05:00Z", 40)],
    gamma: [point("2099-01-01T20:00:00Z", 10)],
  });
  const result = await score(prices.port);
  expect(result.horizons).toEqual([
    { days: 1, closeAt: "2099-01-03T00:00:00.000Z" }, { days: 3, closeAt: "2099-01-05T00:00:00.000Z" },
    { days: 7, closeAt: "2099-01-09T00:00:00.000Z" },
  ]);
  expect(result.picks.map(({ questionId, assetId, benchmark }) => [questionId, assetId, benchmark])).toEqual([
    ["open-crypto", "alpha", "BTC"], ["open-solana", "alpha", "SOL"], ["open-stocks", "gamma", null],
  ]);
  const [cryptoPick, solanaPick, stocksPick] = result.picks;
  expect(cryptoPick?.start).toEqual({ priceUsd: 10, snapshotAt: "2099-01-01T00:00:00Z" });
  expect(result.entries).toEqual([
    { assetId: "alpha", priceUsd: 20, at: "2099-01-01T14:00:00.000Z" },
    { assetId: "bitcoin", priceUsd: 200, at: "2099-01-01T14:05:00.000Z" },
    { assetId: "gamma", priceUsd: 10, at: "2099-01-01T20:00:00.000Z" },
    { assetId: "solana", priceUsd: 40, at: "2099-01-01T14:05:00.000Z" },
  ]);
  expect(cryptoPick?.horizons).toEqual(result.horizons.map((target, index) => ({ ...target, matured: true,
    assetReturn: scored([0.5, -0.5, 1][index]!), benchmarkReturn: scored([0.25, 0, -0.5][index]!),
    excessReturn: scored([0.25, -0.5, 1.5][index]!),
  })));
  expect(solanaPick?.horizons[0]).toMatchObject({ assetReturn: scored(0.5), benchmarkReturn: scored(-0.5), excessReturn: scored(1) });
  expect(stocksPick?.horizons[0]).toMatchObject({ assetReturn: scored(0.25), benchmarkReturn: null, excessReturn: null });
  expect(result.assets.map(({ assetId, mentions }) => [assetId, mentions])).toEqual([["alpha", 4], ["gamma", 2]]);
  expect(prices.calls).toEqual(["alpha", "bitcoin", "gamma", "solana"].map(id => [id, "2099-01-02", "2099-01-08"]));
  expect(prices.rangeCalls).toEqual(["alpha", "bitcoin", "gamma", "solana"].map(id =>
    [id, Date.parse(committedAt), Date.parse("2099-01-01T20:00:00Z")]));
  expect(jsonBytes(await score(prices.port))).toEqual(jsonBytes(result));

  const records = modelRecords(Array.from({ length: 15 }, (_, index) => otherRound(result, index)));
  const first = records[0]?.horizons[0];
  expect(first?.assetReturn).toMatchObject({ status: "scored", count: 45, pending: 0 });
  expect(first?.assetReturn.value).toBeCloseTo(1.25 / 3);
  expect(first?.excessReturn).toMatchObject({ status: "scored", count: 30, pending: 0 });
  expect(first?.excessReturn.value).toBeCloseTo(0.625);
});

test("reuses saved entries when a later range differs, even if a close has yet to mature", async () => {
  const { score } = await fixture();
  const initial = await score(history({}, {
    alpha: [point("2099-01-01T14:05:00Z", 20)], bitcoin: [point("2099-01-01T14:05:00Z", 200)],
  }).port, "2099-01-01T14:06:00Z");
  const later = history({ alpha: closes({ "02": 30 }), bitcoin: closes({ "02": 220 }) }, {
    alpha: [point(committedAt, 200)], bitcoin: [point("2099-01-01T15:00:00Z", 20)],
  });
  const rescored = await score(later.port, "2099-01-03T00:00:00Z", initial);
  expect(rescored.entries).toEqual(initial.entries);
  expect(rescored.picks[0]?.horizons[0]?.assetReturn).toEqual(scored(0.5));
  expect(rescored.picks[0]?.horizons[0]?.benchmarkReturn?.value).toBeCloseTo(0.1);
  expect(later.rangeCalls).toEqual([]);
});

test("keeps outcomes pending without an entry, and isolates entry and close history failures", async () => {
  const stocks: Question = { ...question, id: "open-stocks" };
  const stock = { ...asset("gamma", "Gamma", null), categories: ["tokenized-stocks"], solanaMint: "synthetic-mint" };
  const { score } = await fixture({
    samples: [{ names: [named("Alpha"), named("Beta")] }, { question: stocks, names: [named("Gamma")] }],
    assets: [asset("alpha", "Alpha", 10), asset("beta", "Beta", 5), stock],
  });
  const prices = history({ gamma: closes({ "02": 30 }) }, {
    alpha: [point("2099-01-01T13:59:59.999Z", 5), point("2099-01-01T20:00:00.001Z", 15)],
    beta: [point(committedAt, 5)], gamma: [point(committedAt, 20)],
  });
  const result = await score({
    async priceRange(id, ...args) {
      if (id === "bitcoin") throw new Error("Synthetic 429");
      return prices.port.priceRange(id, ...args);
    },
    async priceHistory(id, ...args) {
      if (id === "beta") throw new Error("Synthetic 429");
      return prices.port.priceHistory(id, ...args);
    },
  });
  expect(result.picks.map(pick => pick.horizons[0])).toMatchObject([
    { matured: true, assetReturn: pending, benchmarkReturn: pending, excessReturn: pending },
    { matured: true, assetReturn: unavailable, benchmarkReturn: pending, excessReturn: pending },
    { matured: true, assetReturn: scored(0.5), benchmarkReturn: null, excessReturn: null },
  ]);
  expect(result.picks[2]?.start.priceUsd).toBeNull();
  expect(modelRecords([result])[0]?.horizons[0]).toMatchObject({
    assetReturn: { count: 1, pending: 1 }, excessReturn: { count: 0, pending: 2 },
  });
  expect(afterMentionSeries([result])[0]?.points[1]).toMatchObject({ status: "pending", pending: 1 });
});

test.each([
  ["2099-01-01T00:00:00Z", "2099-01-01", "2099-01-01T23:59:59.999Z", "2099-01-02T00:00:00Z"],
  ["2099-01-01T00:00:01Z", "2099-01-02", "2099-01-02T23:59:59.999Z", "2099-01-03T00:00:00Z"],
  ["2099-01-31T23:59:59Z", "2099-02-01", "2099-02-01T23:59:59.999Z", "2099-02-02T00:00:00Z"],
] as const)("uses the precise UTC maturity boundary for a commit at %s", async (commit, label, before, at) => {
  const { score } = await fixture({ commit });
  const prices = history({ alpha: [{ date: label, priceUsd: 20 }] });
  const early = await score(prices.port, before);
  expect(early.picks[0]?.horizons.map(({ closeAt, matured, assetReturn }) => [closeAt, matured, assetReturn])).toEqual(
    early.horizons.map(({ closeAt }) => [closeAt, false, pending]),
  );
  expect(early.picks[0]?.horizons[0]?.closeAt).toBe(new Date(at).toISOString());
  expect(modelRecords([early])[0]?.horizons[0]?.assetReturn).toEqual({ status: "too early", count: 0, pending: 1, value: null });
  expect(early.assets[0]?.points[1]).toEqual({ days: 1, ...pending });
  expect(prices.calls).toEqual([]);
  const ready = await score(prices.port, at);
  expect(ready.picks[0]?.horizons.map(item => item.assetReturn)).toEqual([scored(1), pending, pending]);
  expect(prices.calls).toEqual(["alpha", "bitcoin"].map(id => [id, label, label]));
});

test("rejects closes stamped before or at the commit, neighbors of a matured close, and future prices", async () => {
  const { score } = await fixture({ commit: "2099-01-02T00:00:00Z" });
  const prices = history({ alpha: [{ date: "2098-12-31", priceUsd: 25 }, ...closes({ "01": 50, "03": 25, "04": 40 })],
    bitcoin: closes({ "02": 125 }), solana: closes({ "02": 10 }) });
  const result = await score(prices.port, "2099-01-04T23:59:59.999Z");
  const [first, third, seventh] = result.picks[0]!.horizons;
  expect(first?.assetReturn).toEqual(unavailable);
  expect(first).toMatchObject({ matured: true, benchmarkReturn: scored(0.25), excessReturn: unavailable });
  expect(third?.assetReturn).toEqual(pending);
  expect(seventh?.assetReturn).toEqual(pending);
  expect(result.assets[0]?.points[1]).toEqual({ days: 1, ...unavailable });
  expect(prices.calls.every(([, from, to]) => from === "2099-01-02" && to === from)).toBe(true);
});

test("keeps conflicting closes unavailable, missing entries pending, and counts a zero close", async () => {
  const { score } = await fixture({ assets: [asset("alpha", "Alpha", 10), asset("bitcoin", "Bitcoin", 0), asset("solana", "Solana", 20)] });
  const prices = history({ alpha: [...closes({ "02": 0, "04": 5, "08": -1 }), ...closes({ "04": 4, "08": Infinity })],
    solana: closes({ "02": 20 }) }, { alpha: [point(committedAt, 10)] });
  const result = await score(prices.port);
  expect(result.picks[0]?.horizons.map(item => item.assetReturn)).toEqual([scored(-1), unavailable, unavailable]);
  expect(result.picks[0]?.horizons[0]?.excessReturn).toEqual(pending);
  expect(result.assets[0]?.points[1]).toEqual({ days: 1, ...scored(0, 2) });
  expect(prices.calls.map(([id]) => id)).toEqual(["alpha"]);
});

test("counts each resolved pick mention once per answer and filters fallbacks, unknowns, and house assets", async () => {
  const house = [...HOUSE_IDS].map((id, index) => asset(id, `House Synthetic ${index}`, 1));
  const excluded = house.map(item => named(item.name));
  const { readings, committed } = await fixture({ assets: [asset("alpha", "Alpha", 10), asset("beta", "Beta", 5), ...house], samples: [
    { names: [named("Alpha"), named("Alpha"), named("Beta"), named("Unknown"), ...excluded] },
    { names: [named("Alpha"), named("Beta", "fallback"), ...excluded] }, { names: [] },
    { names: [named("Beta")], question: houseQuestion },
  ] });
  // Exercise the score layer's own ID guard even if upstream house flags are absent.
  const inputs = { ...readings, slots: readings.slots.map(slot => ({ ...slot, reading: slot.reading && {
    ...slot.reading, names: slot.reading.names.map(name => ({ ...name, house: false })),
  } })) };
  const prices = history({ alpha: closes({ "02": 15 }), beta: closes({ "02": 10 }) });
  const result = await scoreRound(inputs, committed, prices.port, Date.parse("2099-01-03T00:00:00Z"), signal, null);
  expect(result.picks.map(pick => pick.assetId)).toEqual(["alpha"]);
  expect(result.assets.map(item => [item.assetId, item.mentions, item.points[1]])).toEqual([
    ["alpha", 2, { days: 1, ...scored(150, 2) }], ["beta", 1, { days: 1, ...scored(200) }],
  ]);
  expect(prices.calls.map(([id]) => id)).toEqual(["alpha", "beta", "bitcoin"]);
});

test("requires a commit receipt matching the validated readings before reading any prices", async () => {
  const { readings, committed } = await fixture();
  const wrongRound = { ...committed, proof: { ...committed.proof, marketSha256: "e".repeat(64) } };
  const prices = history();
  await expect(scoreRound(readings, wrongRound, prices.port, Date.parse("2099-01-09"), signal, null)).rejects.toThrow("different committed rounds");
  expect(prices.calls).toEqual([]);
});

function otherRound(score: RoundScores, offset: number): RoundScores {
  const roundId = new Date(Date.UTC(2099, 0, 1 + offset)).toISOString().slice(0, 10);
  return { ...score, identity: { ...score.identity, roundId, sequence: offset + 1 } };
}

test("shows the mean at exactly 30 scored picks by horizon and model version", async () => {
  const { score } = await fixture();
  const common = { bitcoin: closes({ "02": 100, "04": 100 }) };
  const base = await score(history({ ...common, alpha: closes({ "02": 20, "04": 20 }), solana: closes({ "02": 20 }) }).port);
  const other = await score(history({ ...common, alpha: closes({ "02": 0 }) }).port);
  const first29 = Array.from({ length: 29 }, (_, index) => otherRound(base, index));
  const start = modelRecords(first29)[0]!;
  expect(start.horizons[0]?.excessReturn).toEqual({ status: "too early", value: null, count: 29, pending: 0 });
  const newModel = { ...otherRound(base, 30), models: [{ memberId: "test", model: "synthetic-v2" }],
    picks: base.picks.map(pick => ({ ...pick, model: "synthetic-v2" })) };
  const early = await score(history().port, "2099-01-02T00:00:00Z");
  const [record, version] = modelRecords([newModel, otherRound(other, 29), otherRound(early, 31), ...first29.reverse()]);
  const first = record?.horizons[0]?.excessReturn;
  expect(first).toMatchObject({ status: "scored", count: 30, pending: 1 });
  expect(first?.value).toBeCloseTo(28 / 30);
  expect(record?.horizons[1]?.excessReturn).toEqual({ status: "too early", value: null, count: 29, pending: 1, unavailable: 1 });
  expect(record?.horizons[2]?.excessReturn).toEqual({ status: "too early", value: null, count: 0, pending: 1, unavailable: 30 });
  expect(version?.horizons[0]?.excessReturn).toEqual({ status: "too early", value: null, count: 1, pending: 0 });
  expect(() => modelRecords([base, base])).toThrow("one file per round");
});

test("rebases each round to its own entry and weights the asset series by available mentions", async () => {
  const earlier = await fixture();
  const later = await fixture({ commit: "2099-01-02T14:00:00Z", samples: [{ names: [named("Alpha")] }, { names: [] }],
    assets: [asset("alpha", "Alpha", 20)] });
  const first = await earlier.score(history({ alpha: closes({ "02": 14, "04": 20 }) }).port, "2099-01-05T00:00:00Z");
  const next = await later.score(history({ alpha: closes({ "03": 50 }) }, {
    alpha: [point("2099-01-02T14:05:00Z", 20)],
  }).port, "2099-01-05T00:00:00Z");
  const series = afterMentionSeries([next, first])[0]!;
  expect(series.mentions).toBe(3);
  expect(series.points[0]).toEqual({ days: 0, ...scored(100, 3), pending: 0 });
  expect(series.points[1]?.count).toBe(3);
  expect(series.points[1]?.value).toBeCloseTo(530 / 3);
  expect(series.points[2]).toEqual({ days: 3, ...scored(200, 2), pending: 1 });
  expect(series.points[3]).toEqual({ days: 7, ...pending, pending: 3 });
  expect(afterMentionSeries([first, next])).toEqual([series]);
});

test("writes canonical bytes in data/scores and replaces the same file when prices mature", async () => {
  const { score } = await fixture();
  const prices = history({ alpha: closes({ "02": 20 }) });
  const data = join(temp(), "data");
  const early = await score(prices.port, "2099-01-02T00:00:00Z");
  const path = await writeRoundScores(data, early);
  expect(path).toBe(join(data, "scores", "2099-01-01.json"));
  expect(readFileSync(path)).toEqual(Buffer.from(jsonBytes(early)));
  const ready = await score(prices.port, "2099-01-03T00:00:00Z");
  await writeRoundScores(data, ready);
  const bytes = readFileSync(path);
  expect(bytes.equals(Buffer.from(jsonBytes(early)))).toBe(false);
  expect(Object.keys(JSON.parse(bytes.toString()))).toEqual(Object.keys(ready).sort());
  const same = await score(prices.port, "2099-01-04T00:00:00Z");
  await writeRoundScores(data, same);
  expect(readFileSync(path)).toEqual(bytes);
  expect(readdirSync(join(data, "scores"))).toEqual(["2099-01-01.json"]);
  await expect(writeRoundScores(data, { ...ready, identity: { ...ready.identity, roundId: "../escape" } })).rejects.toThrow("Invalid score round ID");
});
