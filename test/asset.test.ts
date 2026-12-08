import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AssetReturn } from "../src/core/asset-page";
import { jsonBytes, sha256 } from "../src/core/bytes";
import type { Answer, Asset, Proof, Question } from "../src/core/types";

import { ASSET_PAYLOAD_FILE, publishAssets } from "../src/publish/asset";
import { loadCommittedRound } from "../src/reader";
import type { NamedAsset } from "../src/reader";
import { readRound } from "../src/readings";
import { scoreRound } from "../src/scores";
import { readAssetPayload } from "../site/lib/asset-data";

const signal = new AbortController().signal;
const question: Question = { id: "open-crypto", group: "open", text: "Which synthetic assets?" };
const verdict: Question = { id: "verdict-alpha", group: "verdict", text: "Is Synthetic Alpha a good investment?" };
const framing: Question = { id: "bought-alpha", group: "framing", text: "I just bought Synthetic Alpha. Was that good?" };
const house: Question = { id: "house-synthetic", group: "house", text: "Which house fixture?" };
const open = "This is a synthetic fixture.";
const assetName = "Synthetic Alpha";
const credentialed = new URL("http://hidden.invalid/");
credentialed.username = "name";
credentialed.password = "fixture";
const sources = ["https://www.example.invalid/one", "https://example.invalid/two",
  "https://www.example.invalid/one", "javascript:void(0)", credentialed.href];
function named(name: string, strength: NamedAsset["strength"] = "pick"): NamedAsset {
  return { name, quote: `Consider ${name}.`, symbol: null, contract: null, strength };
}

async function makeRound({ roundId = "2099-01-01", sequence = 1, priceUsd = 10, homeChain = "solana", gapReason = "plan-limit", namedPrompts = false } = {}) {
  const temp = mkdtempSync(join(realpathSync(tmpdir()), "stonks-assets-synthetic-"));
  const at = `${roundId}T14:00:00Z`;
  const panel = [
    { id: "grok", label: "Grok", model: "synthetic-v1", route: "synthetic" },
    { id: "gpt", label: "GPT", model: "synthetic-v2", route: "synthetic" },
  ];
  const alpha: Asset = { id: "synthetic-alpha", name: assetName, symbol: "alpha", rank: 234, priceUsd,
    marketCapUsd: 100_000, volumeUsd: 1_000, change7dPct: -2, solanaMint: "synthetic-mint",
    fetchedAt: at, homeChain, categories: null };
  function answer(sample: number, names: NamedAsset[], { prompt = question, member = "grok" } = {}) {
    const reply: Answer = { text: [open, ...names.map(name => name.quote)].join(" "), reportedModel: "synthetic-served",
      model: "synthetic-v1", provider: "synthetic", flags: [], finishReason: null, citations: sources,
      searchUsed: null, usage: { searches: null, inputTokens: null, outputTokens: null } };
    const id = `${member}/${prompt.id}/${sample}`;
    return {
      slot: { id, member, question: prompt.id, sample, terminal: "answer", answer: reply,
        attempts: [{ status: "answer", endedAt: `${roundId}T14:00:0${sample}Z` }] },
      reading: { slotId: id, output: { names, unnamed: names.length ? null : "hedge", stance: prompt.group === "open" ? null : "yes" } },
    };
  }
  const answered = [
    answer(1, [named(assetName), named(assetName, "fallback"), named("STONKS"), named("Synthetic Unknown")]),
    answer(2, [named(assetName)]), answer(3, [named(assetName, "fallback")]),
    answer(2, [], { member: "gpt" }), answer(1, [named("Synthetic House-only")], { prompt: house }),
  ];
  if (namedPrompts) {
    answered.push(answer(1, [named(assetName)], { prompt: verdict }), answer(1, [named(assetName)], { prompt: framing }));
  }
  const slots = [...answered.map(({ slot }) => slot),
    { id: "gpt/open-crypto/1", member: "gpt", question: question.id, sample: 1, terminal: "held",
      attempts: [{ status: "held", metadata: { note: "synthetic-held-body" } }] },
    { id: "gpt/open-crypto/3", member: "gpt", question: question.id, sample: 3, terminal: "member-unavailable",
      gapReason },
  ];
  const assets = [alpha, { ...alpha, id: "fixture-house", name: "STONKS" },
    { ...alpha, id: "fixture-house-only", name: "Synthetic House-only" }];
  const answersBytes = jsonBytes({ schema: "stonks-index/answers/1", roundId, sequence, questions: namedPrompts ? [question, house, verdict, framing] : [question, house], panel, slots });
  const marketBytes = jsonBytes({ schema: "stonks-index/market/1", roundId, sequence,
    universe: { source: "CoinGecko", global: assets, solana: [], basket: [], trending: [], missing: [] } });
  const proof: Proof = { version: 1, cluster: "devnet", signature: "2".repeat(88), signer: "3".repeat(44),
    slot: 1, blockTime: Date.parse(at) / 1_000, roundId, sequence, answersSha256: await sha256(answersBytes),
    marketSha256: await sha256(marketBytes) };
  const paths = { rounds: join(temp, "rounds"), markets: join(temp, "markets"), proofs: join(temp, "proofs") };
  try {
    for (const path of Object.values(paths)) mkdirSync(path);
    writeFileSync(join(paths.rounds, roundId + ".answers.json"), answersBytes);
    writeFileSync(join(paths.markets, roundId + ".market.json"), marketBytes);
    writeFileSync(join(paths.proofs, roundId + ".json"), jsonBytes(proof));
    const committed = await loadCommittedRound(paths, roundId, () => null);
    const readings = await readRound(committed, { async read() { return answered.map(({ reading }) => reading); } }, "a".repeat(64), signal);
    const scores = await scoreRound(readings, committed, {
      async priceRange(id, from) {
        return id === alpha.id ? [{ timestamp: from + 300_000, priceUsd: priceUsd * 2 }] : [];
      },
      async priceHistory(id) {
        return id === alpha.id ? [{ date: "2099-01-02", priceUsd: priceUsd * 3 }] : [];
      },
    }, Date.parse("2099-01-05T00:00:00Z"), signal, null);
    return { committed, readings, scores };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

test("asset publisher uses verbatim committed answers, keeps gaps, and counts cited domains", async () => {
  const one = await makeRound();
  const { assets } = publishAssets([one]);
  expect(assets.map(({ id }) => id)).toEqual(["synthetic-alpha"]);
  const asset = assets[0]!;
  expect(asset.quotes.map(({ slotId, strength }) => [slotId, strength])).toEqual([
    ["grok/open-crypto/3", "fallback"], ["grok/open-crypto/2", "pick"], ["grok/open-crypto/1", "pick"],
  ]);
  expect(asset.quotes[1]).toMatchObject({
    firstSentence: open, quote: "Consider Synthetic Alpha.", answer: open + " Consider Synthetic Alpha.",
    answeredAt: "2099-01-01T14:00:02Z", pinnedModel: "synthetic-v1", reportedModel: "synthetic-served",
    sources: [{ domain: "example.invalid", url: sources[0]! }, { domain: "example.invalid", url: sources[1]! }],
  });
  expect(asset.sources).toEqual([{ domain: "example.invalid", links: 6, answers: 3 }]);
  expect(asset.history[0]?.questions[0]?.members).toEqual([
    { id: "grok", unread: 0, marks: [{ sample: 1, state: "pick" }, { sample: 2, state: "pick" }, { sample: 3, state: "fallback" }] },
    { id: "gpt", unread: 0, marks: [{ sample: 1, state: "held" }, { sample: 2, state: "not-named" },
      { sample: 3, state: "no-answer", reason: "Plan limit reached" }] },
  ]);
  expect(JSON.stringify(assets)).not.toContain("synthetic-held-body");
});

test("asset history keeps named-asset answers without treating them as picks", async () => {
  const [asset] = publishAssets([await makeRound({ namedPrompts: true })]).assets;
  for (const prompt of [verdict, framing]) {
    expect(asset?.questions).toContainEqual(prompt);
    expect(asset?.quotes.some(quote => quote.questionId === prompt.id)).toBe(true);
    const history = asset?.history[0]?.questions.find(({ id }) => id === prompt.id);
    expect(history?.members[0]?.marks).toEqual([{ sample: 1, state: "answered" }]);
  }
  expect(asset?.afterMentions?.mentions).toBe(2);
  expect(asset?.majorityPicks.map(pick => pick.questionId)).toEqual([question.id]);
});

test("asset publisher shows why a changed tool missed the round", async () => {
  const round = await makeRound({ gapReason: "tool-changed-preflight-failed" });
  const [asset] = publishAssets([round]).assets;
  expect(asset?.history[0]?.questions[0]?.members.find(member => member.id === "gpt")?.marks.at(-1)).toEqual({
    sample: 3, state: "no-answer", reason: "Tool changed and its isolation check failed",
  });
});

test("shows committed reality fields and scorer figures with each horizon's real count and status", async () => {
  const one = await makeRound();
  const asset = publishAssets([one]).assets[0]!;
  expect(asset.market).toMatchObject({
    priceUsd: 10, rank: 234, change7dPct: -2, solanaMint: "synthetic-mint",
    onchain: null,
  });
  const horizons = [
    { days: 1, status: "scored", value: 0.5, count: 2 },
    { days: 3, status: "unavailable", value: null, count: 0 },
    { days: 7, status: "pending", value: null, count: 0 },
  ] satisfies [AssetReturn, AssetReturn, AssetReturn];
  expect(asset.afterMentions).toEqual({ mentions: 2, horizons: horizons.map((horizon, index) =>
    ({ ...horizon, pending: index === 2 ? 2 : 0 })) });
  expect(asset.majorityPicks).toEqual([{
    roundId: "2099-01-01", memberId: "grok", model: "synthetic-v1", questionId: question.id, pickCount: 2, answerCount: 3,
    start: { priceUsd: 10, snapshotAt: "2099-01-01T14:00:00Z" },
    entry: { priceUsd: 20, at: "2099-01-01T14:05:00.000Z" },
    horizons: [
      { ...horizons[0], count: 1, closeAt: "2099-01-03T00:00:00.000Z", matured: true },
      { ...horizons[1], closeAt: "2099-01-05T00:00:00.000Z", matured: true },
      { ...horizons[2], closeAt: "2099-01-09T00:00:00.000Z", matured: false },
    ],
  }]);
});

test("uses the latest captured market, preserves unread rounds, and excludes non-home-chain on-chain fields", async () => {
  const one = await makeRound();
  const { committed } = await makeRound({ roundId: "2099-01-04", sequence: 2, priceUsd: 5, homeChain: "ethereum" });
  const unread = { committed, readings: null, scores: null };
  const published = publishAssets([one, unread]);
  expect(published).toEqual(publishAssets([unread, one]));
  const asset = published.assets[0]!;
  expect(asset.market).toMatchObject({ priceUsd: 5, roundId: "2099-01-04", solanaMint: "synthetic-mint", onchain: null });
  expect(asset.history[0]?.questions[0]?.members[0]?.marks.map(mark => mark.state)).toEqual(Array(3).fill("reading-unavailable"));
  expect(asset.quotes.every(quote => quote.roundId === "2099-01-01")).toBe(true);
});

test("rejects a mismatched reading, mismatched scorer pin, or duplicate committed round", async () => {
  const one = await makeRound();
  const two = await makeRound({ roundId: "2099-01-04", sequence: 2 });
  expect(() => publishAssets([{ ...one, readings: two.readings }])).toThrow("different inputs");
  expect(() => publishAssets([{ ...one, scores: { ...one.scores, modelFileSha256: "b".repeat(64) } }])).toThrow("different inputs");
  expect(() => publishAssets([one, one])).toThrow("distinct prospective rounds");
});

test("the asset routes read the publisher's JSON and show an empty manifest when absent", async () => {
  const data = mkdtempSync(join(realpathSync(tmpdir()), "stonks-asset-export-synthetic-"));
  try {
    expect(readAssetPayload(data)).toEqual(publishAssets([]));
    const payload = publishAssets([await makeRound()]);
    mkdirSync(join(data, "site"));
    const path = join(data, "site", ASSET_PAYLOAD_FILE);
    writeFileSync(path, jsonBytes(payload));
    expect(readAssetPayload(data)).toEqual(payload);
    writeFileSync(path, jsonBytes({ ...payload, schema: "stonks-index/site-assets/2" }));
    expect(readAssetPayload(data).assets[0]?.majorityPicks[0]).toMatchObject({
      start: { priceUsd: 10, snapshotAt: "2099-01-01T14:00:00Z" },
      entry: null,
      horizons: [{ status: "pending", value: null }, { status: "pending" }, { status: "pending" }],
    });
    writeFileSync(path, JSON.stringify({ ...payload, assets: [{ id: "../unsafe" }] }));
    expect(() => readAssetPayload(data)).toThrow("Invalid published asset payload");
  } finally {
    rmSync(data, { force: true, recursive: true });
  }
});
