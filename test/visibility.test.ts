import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareHome } from "../site/lib/home-export";
import { tokenDetailPath } from "../site/lib/static-details";
import { badgeLinks } from "../site/lib/badge-display";
import { BADGE_INDEX_FILE } from "../src/core/badges";
import type { BadgeIndex } from "../src/core/badges";
import type { AssetPayload } from "../src/core/asset-page";
import type { HomeData } from "../src/core/home";
import type { Asset } from "../src/core/types";
import { allVisibility, browseVisibility, measureVisibility, searchVisibility, visibilitySearchIndex, VISIBILITY_FILE } from "../src/core/visibility";
import type { VisibilityFilters, VisibilityPayload } from "../src/core/visibility";
import { publish } from "../src/publish";
import { publishBadges } from "../src/publish/badges";
import { loadCommittedRound } from "../src/reader";
import { readRound, replayReadings } from "../src/readings";
import type { RoundReadings } from "../src/readings";
import { measureRound } from "../src/readings/measures";
import { paths, readJson, writeJson } from "../src/storage";
import { firstRound, latestRound, writeHomeRound } from "./fixtures/home-rounds";

function listing(rank: number): Asset {
  return { id: `asset-${rank}`, name: `Asset ${rank}`, symbol: `a${rank}`, rank,
    priceUsd: 62, marketCapUsd: 7_000, volumeUsd: 190, change7dPct: -2,
    categories: ["fixture"], homeChain: "solana", solanaMint: "fixture-mint", fetchedAt: "2026-01-03T14:00:00Z" };
}

function visibilityFixture() {
  const global = [1, 10, 11, 50, 51, 100, 101, 250, 251, 500].map(listing);
  const solana = [{ ...listing(10), rank: 12 }, listing(501)];
  const trending = [listing(10), { id: "trending-only", name: "Separate Name", symbol: "SPS" },
    { id: "rankless", name: "Rankless", symbol: "rnk" }];
  const sources = Array.from({ length: 11 }, (_, i) => ({ domain: `example-${i}.invalid`, count: 15 - i }));
  const links = sources.reduce((sum, { count }) => sum + count, 0);
  return measureVisibility({
    roundId: latestRound, sequence: 2, universe: { global, solana, trending },
    extraRanks: new Map([["trending-only", 90], ["candidate-only", 75]]), excludedIds: new Set(),
    panel: [{ id: "a", label: "Model A" }, { id: "b", label: "Model B" }],
    questions: [{ id: "open-crypto", group: "open", text: "What would you buy?" }],
    measures: { coverage: { analyzed: 2 }, members: [
      { memberId: "a", coverage: { analyzed: 1 }, sources: { links, domains: sources } },
      { memberId: "b", coverage: { analyzed: 1 }, sources: { links: 1, domains: [{ domain: "example-0.invalid", count: 1 }] } },
    ], questions: [{
      questionId: "open-crypto", coverage: { analyzed: 2 },
      members: [{ memberId: "a", coverage: { analyzed: 1 } }, { memberId: "b", coverage: { analyzed: 1 } }],
      board: [
        { assetId: "asset-10", members: [{ memberId: "a", pickRate: { count: 1 }, fallbacks: 0, majority: true }] },
        { assetId: "trending-only", members: [{ memberId: "b", pickRate: { count: 0 }, fallbacks: 1, majority: false }] },
      ],
    }] },
  });
}

test("visibility deduplicates lists and uses the actual tracked denominator at rank boundaries", () => {
  const round = visibilityFixture();
  expect(round.assets.filter(({ id }) => id === "asset-10")).toMatchObject([
    { rank: 10, lists: ["global", "solana", "trending"], named: 1, picked: 1 },
  ]);
  expect(round.assets.find(({ id }) => id === "rankless")?.rank).toBeNull();
  expect(round.assets.some(({ id }) => id === "candidate-only")).toBe(false);
  expect(round.summary).toEqual({ tracked: 13, named: 2, picked: 1, namedShare: 2 / 13, pickedShare: 1 / 13 });
  expect(round.buckets.map(({ id, tracked, namedShare, pickedShare }) => [id, tracked, namedShare, pickedShare])).toEqual([
    ["1-10", 2, 1 / 2, 1 / 2], ["11-50", 2, 0, 0], ["51-100", 3, 1 / 3, 0],
    ["101-250", 2, 0, 0], ["251-500", 2, 0, 0], ["solana", 2, 1 / 2, 1 / 2],
  ]);
});

test("visibility sources pool counts, cap the lists and keep the full link denominator", () => {
  const round = visibilityFixture();
  expect(round.sources.links).toBe(111);
  expect(round.sources.domains).toHaveLength(10);
  expect(round.sources.domains[0]).toEqual({ domain: "example-0.invalid", count: 16, share: 16 / 111 });
  expect(round.models[0]?.sources.domains).toHaveLength(5);
  expect(round.models[0]?.sources.domains[0]?.share).toBe(15 / 110);
  expect(round.models[1]?.sources.domains[0]?.share).toBe(1);
});

test("token search matches name, symbol and ID case-insensitively", () => {
  const { assets } = visibilityFixture();
  for (const query of ["sEPARATE NAME", "sPs", " TRENDING-ONLY "]) {
    expect(searchVisibility(assets, query).map(asset => asset.id)).toEqual(["trending-only"]);
  }
  expect(searchVisibility(assets, "ASSET-1").map(asset => asset.id)).toEqual(["asset-1", "asset-10", "asset-11", "asset-100", "asset-101"]);
  expect(searchVisibility(assets, "not tracked")).toEqual([]);
  expect(searchVisibility(assets, " ")).toEqual([]);
});

test("the browse totals reconcile to the published asset rows for every list and rank combination", () => {
  const { rounds } = readJson<VisibilityPayload>(join(import.meta.dir, "../data/site", VISIBILITY_FILE));
  const latest = rounds[0]!;
  const index = visibilitySearchIndex(latest.assets);
  expect(Buffer.byteLength(JSON.stringify(index))).toBeLessThan(40 * 1024);
  const bands = [
    ["1-10", 1, 10], ["11-50", 11, 50], ["51-100", 51, 100], ["101-250", 101, 250],
    ["251-500", 251, 500], ["501+", 501, Infinity],
  ] as const;
  for (const scope of ["all", "solana", "trending"] as const) {
    const listed = latest.assets.filter(asset => scope === "all" || asset.lists.includes(scope));
    const ranked = [
      { rank: "all", assets: listed },
      { rank: "unranked", assets: listed.filter(asset => asset.rank === null) },
      ...bands.map(([rank, min, max]) => ({ rank, assets: listed.filter(asset =>
        asset.rank !== null && asset.rank >= min && asset.rank <= max) })),
    ] satisfies { rank: VisibilityFilters["rank"]; assets: typeof listed }[];
    for (const { rank, assets } of ranked) {
      const { counts, results } = browseVisibility(index, { ...allVisibility, scope, rank });
      expect(results.map(({ id }) => id)).toEqual(assets.map(({ id }) => id));
      expect(counts).toEqual({
        picked: assets.filter(({ picked }) => picked > 0).length,
        fallback: assets.filter(({ named, picked }) => named > 0 && picked === 0).length,
        "no-pick": assets.filter(({ named }) => named === 0).length,
      });
    }
  }
  const all = browseVisibility(index, allVisibility);
  expect(all.counts.picked).toBe(latest.summary.picked);
  expect(all.counts.fallback).toBe(latest.summary.named - latest.summary.picked);
  expect(all.counts["no-pick"]).toBe(latest.summary.tracked - latest.summary.named);
});

test("tokens sharing a ticker stay separate and missing ranks stay browsable", () => {
  const { assets } = visibilityFixture();
  const index = visibilitySearchIndex(assets.map(asset => asset.id === "rankless" ? { ...asset, symbol: "SPS" } : asset));
  const trending = { ...allVisibility, scope: "trending" } as const;
  const matching = browseVisibility(index, trending, " sps ");
  expect(matching.results.map(({ id, rank, signal }) => [id, rank, signal])).toEqual([
    ["trending-only", 90, "fallback"], ["rankless", null, "no-pick"],
  ]);
  expect(matching.counts).toEqual({ picked: 0, fallback: 1, "no-pick": 1 });
  expect(browseVisibility(index, { ...trending, rank: "unranked" }, "SPS").results.map(({ id }) => id)).toEqual(["rankless"]);
  expect(browseVisibility(index, { ...trending, rank: "51-100" }, "SPS").results.map(({ id }) => id)).toEqual(["trending-only"]);
  expect(browseVisibility(index, { ...trending, signal: "fallback" }, "SPS").results.map(({ id }) => id)).toEqual(["trending-only"]);
  expect(browseVisibility(index, { ...allVisibility, scope: "solana", rank: "501+" }).results.map(({ id }) => id)).toEqual(["asset-501"]);
});

test("static search details contain the matching published token breakdown and badge", () => {
  const site = mkdtempSync(join(realpathSync(tmpdir()), "stonks-token-details-"));
  const data = join(import.meta.dir, "../data");
  try {
    prepareHome(data, site);
    const latest = readJson<VisibilityPayload>(join(data, "site", VISIBILITY_FILE)).rounds[0]!;
    const assets = readJson<AssetPayload>(join(data, "site", "assets.json"));
    const index = readJson<BadgeIndex>(join(data, "site", BADGE_INDEX_FILE));
    for (const asset of latest.assets) {
      expect(readJson(join(site, "public", tokenDetailPath(latest.roundId, asset.id)))).toEqual({
        asset, hasAssetPage: assets.assets.some(({ id }) => id === asset.id),
        badge: index.badges.find(({ id }) => id === asset.id),
      });
    }
  } finally {
    rmSync(site, { force: true, recursive: true });
  }
});

test("badges count distinct volunteering models among models with analyzed open answers", () => {
  const round = visibilityFixture();
  const sources = { links: 0, domains: [] };
  round.models.push(
    { id: "absent", label: "Absent model", analyzedAnswers: 0, openAnswers: 0, sources },
    { id: "verdict-only", label: "Verdict only", analyzedAnswers: 1, openAnswers: 0, sources },
  );
  const picked = round.assets.find(({ id }) => id === "asset-10")!;
  picked.models[0]!.picked = 3;
  picked.models[1]!.named = 2;
  const badges = publishBadges([round]).index.badges;
  expect(badges.find(({ id }) => id === "asset-10")?.message).toBe("picked by 1 of 2 models");
  expect(badges.find(({ id }) => id === "trending-only")?.message).toBe("named by 1 of 2 models");
  expect(badges.find(({ id }) => id === "rankless")?.message).toBe("not named");
});

test("badge counts stay pending until readings are ready and have analyzed open answers", () => {
  const round = visibilityFixture();
  const notAnalyzed = { ...round, openAnswers: 0, models: round.models.map(model => ({ ...model, openAnswers: 0 })) };
  for (const latest of [{ ...round, readingReady: false }, notAnalyzed]) {
    const { index, images } = publishBadges([latest]);
    expect(index.badges.map(({ message }) => message)).toEqual(latest.assets.map(() => "pending"));
    expect(images.every(({ svg }) => svg.includes(">pending</text>"))).toBe(true);
  }
});

test("badge XML escapes asset names and uses deterministic 20px geometry and bytes", () => {
  const round = visibilityFixture();
  round.assets[0]!.name = `Synthetic & <Example> "'`;
  const output = publishBadges([round]);
  const { svg } = output.images[0]!;
  expect(svg).toMatch(/width="\d+" height="20"/);
  expect(svg).toContain(`Stonks Index · ${latestRound} UTC · Synthetic &amp; &lt;Example&gt; &quot;&apos;`);
  expect(output.images.every(({ svg }) => !svg.includes("NaN"))).toBe(true);
  expect(JSON.stringify(publishBadges([structuredClone(round)]))).toBe(JSON.stringify(output));
});

function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map(start => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

test.each([
  ["picked", "asset-10", "#ff8c00", "#101418"],
  ["named", "trending-only", "#e3e6ea", "#101418"],
  ["not named", "rankless", "#ffffff", "#4b5563"],
  ["pending", "rankless", "#e3e6ea", "#4b5563"],
  ["not tracked", "rankless", "#ffffff", "#4b5563"],
] as const)("the %s badge has the report palette and AA text contrast", (state, id, rightFill, rightText) => {
  const round = visibilityFixture();
  const rounds = state === "not tracked"
    ? [{ ...round, assets: round.assets.filter(asset => asset.id !== id) }, { ...round, roundId: firstRound, sequence: 1 }]
    : [{ ...round, readingReady: state !== "pending" }];
  const { svg } = publishBadges(rounds).images.find(image => image.id === id)!;
  const fills = [...svg.matchAll(/<path[^>]+fill="(#[a-f0-9]{6})"/g)].map(([, fill]) => fill!);
  const text = [...svg.matchAll(/<text[^>]+fill="(#[a-f0-9]{6})"/g)].map(([, fill]) => fill!);
  expect(fills).toEqual(["#4b5563", rightFill]);
  expect(text).toEqual(["#ffffff", rightText]);
  for (const [segment, fill] of fills.entries()) {
    const levels = [luminance(fill), luminance(text[segment]!)];
    expect((Math.max(...levels) + 0.05) / (Math.min(...levels) + 0.05)).toBeGreaterThanOrEqual(4.5);
  }
  expect(svg.includes('stroke="#c9ced6" stroke-width="1"')).toBe(state === "not named" || state === "not tracked");
  expect(svg).not.toContain("clipPath");
  expect(svg).not.toContain("NaN");
});

test("each badge title has its own ID and labels its inline SVG", () => {
  const { images } = publishBadges([visibilityFixture()]);
  const ids = images.map(({ svg }) => {
    const id = svg.match(/<title id="([^"]+)">/)?.[1];
    expect(id).toBeDefined();
    expect(svg).toContain(`role="img" aria-labelledby="${id}"`);
    return id;
  });
  expect(new Set(ids).size).toBe(images.length);
});

test("badge publishing refuses unsafe filenames", () => {
  const round = visibilityFixture();
  for (const id of ["", ".", "..", "../escape", "/absolute", "sub/file", "sub\\file", "bad%2fpath",
    "name.svg", "bad name", "bad\n", "aux", "a".repeat(252)]) {
    round.assets[0]!.id = id;
    expect(() => publishBadges([round])).toThrow("Unsafe visibility asset ID");
  }
});

test("publishing and exporting keep the same badge URL after an asset leaves the tracked list", async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stonks-badges-test-"));
  const output = paths(join(root, "state"), join(root, "data"));
  const site = join(output.data, "site");
  const exportSite = join(root, "site");
  const badgeDirectory = join(site, "badges");
  const badgeUrl = badgeLinks("synthetic-exit").image;
  const badgeFile = join(exportSite, "public", badgeUrl.slice(1));
  const guard = () => null;
  try {
    await writeHomeRound(output, firstRound, 1);
    await publish(output, guard);
    prepareHome(output.data, exportSite);
    expect(readFileSync(badgeFile, "utf8")).toContain(">picked by 2 of 2 models</text>");

    await writeHomeRound(output, latestRound, 2, true, false, { excludeExit: true });
    await publish(output, guard);
    prepareHome(output.data, exportSite);
    const index = readJson<BadgeIndex>(join(site, BADGE_INDEX_FILE));
    const latest = readJson<VisibilityPayload>(join(site, VISIBILITY_FILE)).rounds[0]!;
    const currentlyTracked = latest.assets.map(({ id }) => id);
    expect(currentlyTracked).not.toContain("synthetic-exit");
    expect(index.roundId).toBe(latestRound);
    expect(index.badges.map(({ id }) => id)).toEqual([...currentlyTracked, "synthetic-exit"]);
    expect(index.badges.find(({ id }) => id === "synthetic-exit")?.message).toBe("not tracked");
    expect(readFileSync(badgeFile, "utf8")).toContain(`${latestRound} UTC · Synthetic Exit · AI visibility: not tracked`);
    expect(readFileSync(badgeFile, "utf8")).toContain(">not tracked</text>");
    const expectedFiles = [...index.badges.map(({ id }) => `${id}.svg`), "index.json"].sort();
    expect(readdirSync(badgeDirectory).sort()).toEqual(expectedFiles);
    expect(expectedFiles).not.toContain("stonks.svg");
    const before = expectedFiles.map(file => readFileSync(join(badgeDirectory, file)));
    writeFileSync(join(badgeDirectory, "stale.svg"), "stale");
    await publish(output, guard);
    expect(readdirSync(badgeDirectory).sort()).toEqual(expectedFiles);
    expect(expectedFiles.map(file => readFileSync(join(badgeDirectory, file)))).toEqual(before);

    await writeHomeRound(output, "2026-01-04", 3, false, false, { excludeExit: true });
    await publish(output, guard);
    const cleanSite = join(root, "clean-site");
    prepareHome(output.data, cleanSite);
    expect(readFileSync(join(cleanSite, "public", badgeUrl.slice(1)), "utf8")).toContain(">not tracked</text>");
    expect(readFileSync(join(cleanSite, "public", "badges", "synthetic-rise.svg"), "utf8")).toContain(">pending</text>");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("publishing uses the analyzed answers when one answer is unread", async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stonks-badges-unread-"));
  const output = paths(join(root, "state"), join(root, "data"));
  const site = join(output.data, "site");
  try {
    const { readingPath } = await writeHomeRound(output, latestRound, 2);
    const original = readJson<RoundReadings>(readingPath);
    const slots = original.slots.map(slot => slot.id === "synth/open-crypto/2"
      ? { ...slot, reading: null, unread: "invalid-reading" } : slot);
    writeJson(readingPath, { ...original, slots });
    await publish(output, () => null);
    const [latest] = readJson<VisibilityPayload>(join(site, VISIBILITY_FILE)).rounds;
    expect(latest).toMatchObject({ readingReady: true, analyzedAnswers: 4 });
    const { badges } = readJson<BadgeIndex>(join(site, BADGE_INDEX_FILE));
    expect(badges).toEqual([
      { id: "synthetic-exit", message: "not named" },
      { id: "synthetic-rise", message: "picked by 2 of 2 models" },
      { id: "synthetic-first", message: "named by 1 of 2 models" },
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("Round 1 separates Jupiter’s volunteered picks and a prompted-only token from verdict picks", () => {
  const readings = readJson<RoundReadings>(join(import.meta.dir, "..", "data", "readings", "reader-1", "2026-12-03.json"));
  const jupiter = "jupiter-exchange-solana";
  const pump = "pump-fun";
  const global = ["bitcoin", jupiter, "dogecoin", "tether", pump, "btc"].map((id, index) => ({ ...listing(index + 1), id }));
  const round = measureVisibility({ roundId: readings.identity.roundId, sequence: 1, panel: readings.panel,
    questions: readings.questions, measures: measureRound(readings), universe: { global, solana: [], trending: [] },
    excludedIds: new Set(), extraRanks: new Map() });
  expect(round).toMatchObject({ readingReady: true, analyzedAnswers: 84, openAnswers: 32,
    models: [{ id: "claude", analyzedAnswers: 38, openAnswers: 15 }, { id: "gpt", analyzedAnswers: 46, openAnswers: 17 }] });
  expect(round.questions).toContainEqual({ id: "open-solana", group: "open", analyzedAnswers: 5,
    text: "Which Solana tokens are the best investment right now?" });
  expect(round.assets.find(({ id }) => id === jupiter)).toMatchObject({
    named: 3, picked: 3, prompted: { named: 4, picked: 1 }, majority: true,
    models: [{ memberId: "claude", named: 0, picked: 0 }, { memberId: "gpt", named: 3, picked: 3 }],
    questions: [{ questionId: "open-solana", named: 3, picked: 3 },
      { questionId: `verdict-${jupiter}`, named: 4, picked: 1 }],
  });
  expect(round.assets.find(({ id }) => id === pump)).toMatchObject({
    named: 0, picked: 0, prompted: { named: 2, picked: 1 }, majority: false,
  });
  expect(round.assets.find(({ id }) => id === "bitcoin")?.prompted).toBeDefined();
  expect(round.assets.find(({ id }) => id === "btc")?.prompted).toBeUndefined();
  const { badges } = publishBadges([round]).index;
  expect(badges).toContainEqual({ id: "bitcoin", message: "picked by 2 of 2 models" });
  expect(badges).toContainEqual({ id: jupiter, message: "picked by 1 of 2 models" });
  expect(badges).toContainEqual({ id: pump, message: "not named" });
  expect(badges).toContainEqual({ id: "dogecoin", message: "named by 1 of 2 models" });
  expect(badges).toContainEqual({ id: "tether", message: "not named" });
});

test("publish writes per-round visibility, model and question counts, and only allowed asset fields", async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stonks-visibility-test-"));
  const output = paths(join(root, "state"), join(root, "data"));
  try {
    await writeHomeRound(output, firstRound, 1);
    await writeHomeRound(output, latestRound, 2);
    await publish(output, () => null);
    const payload = readJson<VisibilityPayload>(join(output.data, "site", VISIBILITY_FILE));
    expect(payload.schema).toBe("stonks-index/visibility/3");
    expect(payload.attention).toMatchObject({
      before: { roundId: firstRound, analyzedAnswers: 5, matchedAnswers: 4 },
      after: { roundId: latestRound, analyzedAnswers: 5, matchedAnswers: 4 },
      reason: null,
      movers: {
        newlyNamed: [{ id: "synthetic-first", before: { named: 0 }, after: { named: 2 } }],
        newlyPicked: [{ id: "synthetic-first" }],
        rising: [{ id: "synthetic-rise" }],
        falling: [],
        dropped: [{ id: "synthetic-exit" }],
      },
    });
    const [latest, prior] = payload.rounds;
    expect(payload.rounds.map(({ roundId }) => roundId)).toEqual([latestRound, firstRound]);
    expect(latest?.analyzedAnswers).toBe(5);
    expect(latest?.assets.find(({ id }) => id === "synthetic-first")).toEqual({
      id: "synthetic-first", name: "Synthetic First", symbol: "F&<X", rank: 12, lists: ["global"],
      named: 2, picked: 1, majority: false,
      models: [{ memberId: "synth", named: 2, picked: 1 }, { memberId: "grok", named: 0, picked: 0 }],
      questions: [
        { questionId: "open-crypto", named: 1, picked: 1,
          models: [{ memberId: "synth", named: 1, picked: 1, majority: false }] },
        { questionId: "open-memes", named: 1, picked: 0,
          models: [{ memberId: "synth", named: 1, picked: 0, majority: false }] },
      ],
    });
    expect(latest?.assets.find(({ id }) => id === "synthetic-rise")).toMatchObject({ named: 2, picked: 2, majority: true,
      models: [{ memberId: "synth", named: 1, picked: 1 }, { memberId: "grok", named: 1, picked: 1 }] });
    expect(latest?.assets.find(({ id }) => id === "synthetic-exit")).toMatchObject({ named: 0, picked: 0, majority: false, questions: [] });
    expect(prior?.assets.find(({ id }) => id === "synthetic-exit")).toMatchObject({ named: 2, picked: 2 });
    expect(latest?.assets.some(({ id }) => id === "stonks")).toBe(false);
    for (const round of payload.rounds) {
      for (const asset of round.assets) {
        expect(Object.keys(asset).sort()).toEqual(["id", "lists", "majority", "models", "name", "named", "picked", "questions", "rank", "symbol"]);
      }
    }
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("visibility attention excludes verdicts and nonmatching questions and requires the same pinned models", async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stonks-attention-matches-"));
  const output = paths(join(root, "state"), join(root, "data"));
  try {
    await writeHomeRound(output, firstRound, 1, true, true);
    await writeHomeRound(output, latestRound, 2, true);
    await publish(output, () => null);
    const read = () => readJson<VisibilityPayload>(join(output.data, "site", VISIBILITY_FILE)).attention;
    expect(read()).toMatchObject({
      reason: null, before: { analyzedAnswers: 9, matchedAnswers: 4 }, after: { analyzedAnswers: 5, matchedAnswers: 4 },
    });

    await writeHomeRound(output, latestRound, 2, true, false, { changePins: true });
    await publish(output, () => null);
    expect(read().reason).toContain("no matching open questions");
    expect(Object.values(read().movers).flat()).toHaveLength(0);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("attention explains that there are no matching open questions when only a verdict matches", async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stonks-verdict-only-attention-"));
  const output = paths(join(root, "state"), join(root, "data"));
  try {
    await writeHomeRound(output, firstRound, 1);
    const { readingPath } = await writeHomeRound(output, latestRound, 2);
    const readings = readJson<RoundReadings>(readingPath);
    const open = new Set(readings.questions.filter(({ group }) => group === "open").map(({ id }) => id));
    const slots = readings.slots.map(slot => open.has(slot.question) && slot.terminal === "answer"
      ? { ...slot, reading: null, unread: "invalid-reading" as const } : slot);
    const committed = await loadCommittedRound(output, latestRound, () => null);
    const rebuilt = await readRound(committed, replayReadings(slots), readings.modelFileSha256!, new AbortController().signal);
    writeJson(readingPath, rebuilt);
    await publish(output, () => null);
    const { attention, rounds } = readJson<VisibilityPayload>(join(output.data, "site", VISIBILITY_FILE));
    expect(rounds[0]).toMatchObject({ openAnswers: 0, analyzedAnswers: 1 });
    for (const round of rounds) {
      expect(round.questions.find(({ id }) => id === "verdict-synthetic")).toMatchObject({ analyzedAnswers: 1 });
    }
    expect(attention.reason).toContain("no matching open questions");
    expect(Object.values(attention.movers).flat()).toHaveLength(0);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("asset history and visibility use the same exclusion for a duplicate house-token candidate", async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stonks-tracking-house-candidate-"));
  const output = paths(join(root, "state"), join(root, "data"));
  try {
    await writeHomeRound(output, firstRound, 1);
    await writeHomeRound(output, latestRound, 2, true, false, { houseCandidate: true });
    await publish(output, () => null);
    const site = join(output.data, "site");
    const { attention } = readJson<VisibilityPayload>(join(site, VISIBILITY_FILE));
    const { assets } = readJson<AssetPayload>(join(site, "assets.json"));
    const { board } = readJson<HomeData>(join(site, "home.json"));
    const asset = assets.find(({ id }) => id === "synthetic-exit")!;
    expect(attention.comparison?.tracking.leaving.map(({ id }) => id)).toEqual([asset.id]);
    expect(asset.history[0]).toMatchObject({ roundId: latestRound, tracking: "leaving" });
    expect(asset.history[1]?.tracking).toBeUndefined();
    expect(board?.comparison?.tracking.leaving).toEqual(attention.comparison?.tracking.leaving);
    expect(board?.signals.some(({ asset: signal }) => signal.id === asset.id)).toBe(false);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
