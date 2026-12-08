import { expect, test } from "bun:test";
import { assetWhy, type AssetWhyQuote } from "../src/core/asset-why";

const quote = (slotId: string, memberId: string, questionId: string, strength: AssetWhyQuote["strength"] = "pick",
  roundId = "2026-01-03"): AssetWhyQuote => ({ roundId, slotId, memberId, questionId, strength });

test("one answer per model from the latest round, a direct verdict answer first, then a pick, then a fallback", () => {
  const quotes = [
    quote("a1", "alpha", "open-solana"),
    quote("a2", "alpha", "verdict-synthetic-token"),
    quote("b1", "beta", "open-crypto", "fallback"),
    quote("b2", "beta", "open-solana"),
    quote("c1", "gamma", "open-crypto", "fallback"),
    quote("d1", "delta", "verdict-synthetic-token", "pick", "2026-01-02"),
  ];
  expect(assetWhy("synthetic-token", quotes, "2026-01-03", ["gamma", "beta", "alpha", "delta"])
    .map(({ slotId }) => slotId)).toEqual(["c1", "b2", "a2"]);
});

test("within a rank the first published answer wins", () => {
  const quotes = [quote("a1", "alpha", "open-crypto"), quote("a2", "alpha", "open-solana")];
  expect(assetWhy("synthetic-token", quotes, "2026-01-03", ["alpha"]).map(({ slotId }) => slotId)).toEqual(["a1"]);
});

test("the direct verdict question follows the published ticker alias", () => {
  const quotes = [quote("a1", "alpha", "open-crypto"), quote("a2", "alpha", "verdict-btc")];
  expect(assetWhy("bitcoin", quotes, "2026-01-03", ["alpha"]).map(({ slotId }) => slotId)).toEqual(["a2"]);
});

test("no round means no reasons, and older rounds never fill a gap", () => {
  const quotes = [quote("a1", "alpha", "open-crypto", "pick", "2026-01-02")];
  expect(assetWhy("synthetic-token", quotes, undefined, ["alpha"])).toEqual([]);
  expect(assetWhy("synthetic-token", quotes, "2026-01-03", ["alpha"])).toEqual([]);
});
