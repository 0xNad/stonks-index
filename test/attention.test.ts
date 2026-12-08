import { expect, test } from "bun:test";
import { comparisonText } from "../src/core/round-comparison";
import { measureAttention } from "../src/core/attention";
import type { VisibilityRound } from "../src/core/visibility";

type Asset = [id: string, named: number, picked?: number];

function round(sequence: number, analyzedAnswers: number, assets: Asset[]): VisibilityRound {
  const sources = { links: 0, domains: [] };
  return {
    roundId: `2026-01-0${sequence}`, sequence, analyzedAnswers, openAnswers: analyzedAnswers, readingReady: true,
    buckets: [], sources,
    summary: { tracked: assets.length, named: 0, picked: 0, namedShare: null, pickedShare: null },
    models: [{ id: "model", label: "Model", analyzedAnswers, openAnswers: analyzedAnswers, sources }],
    questions: [{ id: "open", text: "Which tokens would you buy?", group: "open", analyzedAnswers }],
    assets: assets.map(([id, named, picked = named]) => {
      const models = [{ memberId: "model", named, picked }];
      return { id, name: id, symbol: id, lists: ["global"], rank: null, named, picked, majority: false, models,
        questions: [{ questionId: "open", named, picked, models: [{ ...models[0]!, majority: false }] }] };
    }),
  };
}

function compare(first: VisibilityRound, last: VisibilityRound) {
  return measureAttention(last, first, [{ questionId: "open", members: [{
    memberId: "model", before: { analyzed: first.analyzedAnswers }, after: { analyzed: last.analyzedAnswers },
  }] }]);
}

test("attention classifies naming and picks across both tracked universes", () => {
  const { movers, before, after, reason } = compare(
    round(1, 100, [["old", 4], ["new", 0], ["first-pick", 4, 0], ["up", 4], ["down", 10], ["stopped-picking", 10, 4], ["quiet", 0]]),
    round(2, 200, [["old", 0], ["new", 3], ["first-pick", 8, 1], ["up", 15], ["down", 12], ["stopped-picking", 20, 0], ["quiet", 0]]),
  );
  expect(reason).toBeNull();
  expect(before).toEqual({ roundId: "2026-01-01", analyzedAnswers: 100, matchedAnswers: 100 });
  expect(after).toEqual({ roundId: "2026-01-02", analyzedAnswers: 200, matchedAnswers: 200 });
  expect(movers.newlyNamed.map(({ id }) => id)).toEqual(["new"]);
  expect(movers.newlyPicked.map(({ id }) => id)).toEqual(["new", "first-pick"]);
  expect(movers.rising.map(({ id }) => id)).toEqual(["up"]);
  expect(movers.falling.map(({ id }) => id)).toEqual(["down", "stopped-picking"]);
  expect(movers.dropped.map(({ id }) => id)).toEqual(["old"]);
  expect(movers.dropped[0]?.after).toEqual({ named: 0, picked: 0, namedShare: 0, pickedShare: 0 });
  expect(movers.newlyNamed[0]?.after).toEqual({ named: 3, picked: 3, namedShare: 0.015, pickedShare: 0.015 });
});

test("attention includes exactly two percentage points in each direction and excludes smaller changes", () => {
  const { movers } = compare(
    round(1, 100, [["rise-edge", 4], ["rise-below", 4], ["rise-above", 4], ["fall-edge", 4], ["fall-below", 4], ["fall-above", 4]]),
    round(2, 200, [["rise-edge", 12], ["rise-below", 11], ["rise-above", 13], ["fall-edge", 4], ["fall-below", 5], ["fall-above", 3]]),
  );
  expect(movers.rising.map(({ id }) => id)).toEqual(["rise-above", "rise-edge"]);
  expect(movers.falling.map(({ id }) => id)).toEqual(["fall-above", "fall-edge"]);
});

test("attention ranks by relative change even when answer counts differ and raw count gains disagree", () => {
  const { movers } = compare(
    round(1, 100, [["bigger-count-gain", 20], ["bigger-share-gain", 1], ["more-picks-lower-share", 30]]),
    round(2, 200, [["bigger-count-gain", 46], ["bigger-share-gain", 12], ["more-picks-lower-share", 40]]),
  );
  expect(movers.rising.map(({ id }) => id)).toEqual(["bigger-share-gain", "bigger-count-gain"]);
  expect(movers.falling.map(({ id }) => id)).toEqual(["more-picks-lower-share"]);
});

test("attention uses pick share for a change when naming share stays flat and allows opposite moves", () => {
  const { movers } = compare(round(1, 100, [["pick-rise", 20, 4], ["mixed", 20, 10]]),
    round(2, 100, [["pick-rise", 20, 8], ["mixed", 30, 2]]));
  expect(movers.rising.map(({ id }) => id)).toEqual(["mixed", "pick-rise"]);
  expect(movers.falling.map(({ id }) => id)).toEqual(["mixed"]);
});

test("attention caps ranked classes at ten and breaks ties by CoinGecko ID", () => {
  const ids = Array.from({ length: 12 }, (_, index) => `asset-${String(index).padStart(2, "0")}`);
  const { movers } = compare(round(1, 100, ids.map(id => [id, 0])), round(2, 100, ids.toReversed().map(id => [id, 1])));
  expect(movers.newlyNamed.map(({ id }) => id)).toEqual(ids.slice(0, 10));
  expect(movers.newlyPicked.map(({ id }) => id)).toEqual(ids.slice(0, 10));
});

test("attention explains a missing, unmatched or unread preceding round", () => {
  const previous = round(1, 100, [["old", 10]]);
  const current = round(2, 200, [["new", 8]]);
  const cases = [
    [measureAttention(current), "Two rounds are needed"],
    [measureAttention(current, previous), "no matching open questions"],
    [compare({ ...previous, readingReady: false }, current), "Readings are needed"],
  ] as const;
  for (const [result, reason] of cases) {
    expect(result.reason).toContain(reason);
    expect(Object.values(result.movers).flat()).toHaveLength(0);
  }
});

test("attention labels the last publication and the missed UTC day", () => {
  const prior = { ...round(1, 100, [["asset", 10]]), roundId: "2026-12-02" };
  const current = { ...round(2, 100, [["asset", 20]]), roundId: "2026-12-04" };
  const result = compare(prior, current);
  expect(result.movers.rising).toHaveLength(1);
  expect(comparisonText(current, result.comparison!.previous, result.comparison!.models))
    .toBe("Round 2 vs round 1 (2 Dec), Model. No round on 3 Dec.");
});

test("tracking changes stay separate even when the underlying picks are unchanged", () => {
  const result = compare(round(1, 3, [["leaves", 2], ["stays", 1]]),
    round(2, 3, [["enters", 2], ["stays", 1]]));
  expect(result.comparison?.tracking).toMatchObject({ entering: [{ id: "enters" }], leaving: [{ id: "leaves" }] });
  expect(Object.values(result.movers).flat()).toEqual([]);
});

test("fixed model weights isolate a per-model rate change from a changing answer mix", () => {
  const asset = (sequence: number, picked: number) => round(sequence, 10, [["asset", picked]]);
  const prior = asset(1, 2);
  const current = asset(2, 8);
  const members = [
    { memberId: "model", before: { analyzed: 2 }, after: { analyzed: 8 } },
    { memberId: "other", before: { analyzed: 8 }, after: { analyzed: 2 } },
  ];
  const matched = [{ questionId: "open", members }];
  expect(Object.values(measureAttention(current, prior, matched).movers).flat()).toEqual([]);
  const changed = asset(2, 4);
  const result = measureAttention(changed, prior, matched);
  expect(result.movers.falling[0]).toMatchObject({ before: { picked: 2, pickedShare: 0.5 },
    after: { picked: 4, pickedShare: 0.25 }, smallSample: true });
  expect(result.comparison?.models[0]).toMatchObject({ before: 2, after: 8 });
});
