import { expect, test } from "bun:test";
import { coverageValue, isOnchainMetrics, missingMetrics, poolAge, SOLANA_LIQUIDITY_FLOOR_USD, solanaLiquidityFlag } from "../src/core/onchain-coverage";
import { coinGeckoOnchain } from "../src/market/adapters/coingecko-onchain";

const mint = "7".repeat(44); // Synthetic registry match.
const signal = new AbortController().signal;
const pool = (address: string, reserve: number, volume: number, createdAt?: string) => ({
  attributes: { address, reserve_in_usd: String(reserve), volume_usd: { h24: String(volume) }, pool_created_at: createdAt },
});

function fixture(reply: (suffix: string) => Response) {
  const calls: string[] = [];
  const request = (async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("https://api.geckoterminal.com");
    expect(init?.headers).toEqual({ accept: "application/json" });
    const suffix = url.pathname.split("/").at(-1) + url.search;
    calls.push(suffix);
    return reply(suffix);
  }) as typeof fetch;
  return { calls, source: coinGeckoOnchain(request, 0) };
}

test("reads the deepest pool across pages and the token-info fields from two keyless endpoints", async () => {
  const { calls, source } = fixture(suffix => {
    if (suffix === "pools?page=1") {
      return Response.json({ data: Array.from({ length: 20 }, (_, i) => pool(String(i), 12, 600, "2099-01-01T04:30:00Z")) });
    }
    if (suffix === "pools?page=2") return Response.json({ data: [pool("deepest", 150_000, 321, "2099-01-02T00:00:00Z")] });
    return Response.json({ data: { attributes: { address: mint, holders: { count: 10 },
      mint_authority: "4".repeat(44), freeze_authority: "5".repeat(44), is_honeypot: true } } });
  });
  const { metrics, requests } = await source.forMint(mint, signal);
  expect(calls).toEqual(["pools?page=1", "pools?page=2", "info"]);
  expect(requests).toEqual({ attempted: 3, succeeded: 3 });
  expect(metrics).toEqual({ liquidityUsd: { value: 150_000, reason: null }, volume24hUsd: { value: 321, reason: null },
    poolCount: { value: 21, reason: null }, holderCount: { value: 10, reason: null }, poolList: "complete",
    poolCreatedAt: { value: "2099-01-02T00:00:00.000Z", reason: null },
    mintAuthority: { value: true, reason: null }, freezeAuthority: { value: true, reason: null },
    honeypot: { value: true, reason: null },
  });
  expect(solanaLiquidityFlag(metrics)).toBe("thin");
  expect(poolAge(metrics.poolCreatedAt, "2099-01-31T23:59:59Z").newPool).toBe(true);
  expect(poolAge(metrics.poolCreatedAt, "2099-02-01T00:00:00Z")).toEqual({ days: coverageValue(30), newPool: false });
});

test("missing age, holders and safety fields have independent explicit reasons", async () => {
  const { source } = fixture(suffix => suffix === "info"
    ? Response.json({ data: { attributes: { address: mint, freeze_authority: null } } })
    : Response.json({ data: [pool("synthetic", 240_000, 321)] }));
  const { metrics, requests } = await source.forMint(mint, signal);
  const missing = { value: null, reason: "not-returned" } as const;
  expect(requests).toEqual({ attempted: 2, succeeded: 2 });
  expect(metrics).toMatchObject({
    poolCreatedAt: missing, mintAuthority: missing, freezeAuthority: missing, honeypot: missing, holderCount: missing,
  });
  expect(poolAge(metrics.poolCreatedAt, "2099-01-02T00:00:00Z")).toEqual({ days: missing, newPool: null });
  expect(solanaLiquidityFlag(metrics)).toBeNull();
});

test.each([
  ["yes", true], ["YES", true], ["no", false], ["NO", false],
  [null, null], [undefined, null], ["1".repeat(31) + "2", true], ["maybe", null],
  ["2".repeat(32), null], ["z".repeat(44), null], [true, null],
] as const)("reads the token-info authority value %s", async (value, expected) => {
  const { source } = fixture(suffix => suffix === "info"
    ? Response.json({ data: { attributes: { address: mint, mint_authority: value, freeze_authority: value } } })
    : Response.json({ data: [] }));
  const { metrics } = await source.forMint(mint, signal);
  expect(metrics.mintAuthority).toEqual(coverageValue(expected));
  expect(metrics.freezeAuthority).toEqual(coverageValue(expected));
  expect(isOnchainMetrics(metrics)).toBe(true);
});

test.each([false, "unknown"] as const)("preserves an explicit honeypot value of %s", async flag => {
  const { source } = fixture(suffix => suffix === "info"
    ? Response.json({ data: { attributes: { address: mint, is_honeypot: flag } } }) : Response.json({ data: [] }));
  expect((await source.forMint(mint, signal)).metrics.honeypot).toEqual(coverageValue(flag));
});

test("does not make a request without a verified mint", async () => {
  const { calls, source } = fixture(() => { throw Error("Unexpected request"); });
  expect(await source.forMint("", signal)).toEqual({ metrics: missingMetrics("not-returned"), requests: { attempted: 0, succeeded: 0 } });
  expect(calls).toEqual([]);
});

test("a rate limit records its reason and stops the entire capture's further calls", async () => {
  const { calls, source } = fixture(() => new Response(null, { status: 429, headers: { "Retry-After": "55" } }));
  expect(await source.forMint(mint, signal)).toEqual({
    metrics: missingMetrics("rate-limited"), requests: { attempted: 1, succeeded: 0 },
  });
  expect(await source.forMint("8".repeat(44), signal)).toEqual({
    metrics: missingMetrics("rate-limited"), requests: { attempted: 0, succeeded: 0 },
  });
  expect(calls).toEqual(["pools?page=1"]);
});

test("an empty pool response counts zero with unchecked liquidity and an independent holder state", async () => {
  const { calls, source } = fixture(suffix => suffix === "info"
    ? new Response(null, { status: 403 }) : Response.json({ data: [] }));
  const { metrics: coverage, requests } = await source.forMint(mint, signal);
  expect(calls).toEqual(["pools?page=1", "info"]);
  expect(requests).toEqual({ attempted: 2, succeeded: 1 });
  expect(coverage).toMatchObject({ liquidityUsd: { value: null, reason: "no-pools" },
    volume24hUsd: { value: null, reason: "no-pools" }, poolCount: { value: 0, reason: null },
    holderCount: { value: null, reason: "not-available-on-tier" }, poolList: "complete" });
  expect(solanaLiquidityFlag(coverage)).toBe("unchecked");
});

test("partial pools below the floor stay unchecked; an observed pool at the floor clears the flag", async () => {
  const { calls, source } = fixture(suffix => {
    if (suffix === "pools?page=1") {
      return Response.json({ data: Array.from({ length: 20 }, (_, i) => pool(String(i), 120_000, 600)) });
    }
    if (suffix === "pools?page=2") return new Response(null, { status: 503 });
    return Response.json({ data: { attributes: { address: mint, holders: { count: 0 } } } });
  });
  const { metrics: coverage, requests } = await source.forMint(mint, signal);
  expect(calls).toEqual(["pools?page=1", "pools?page=2", "info"]);
  expect(requests).toEqual({ attempted: 3, succeeded: 2 });
  expect(coverage).toMatchObject({ poolCount: { value: 20, reason: null }, holderCount: { value: 0, reason: null },
    poolList: "request-failed" });
  expect(solanaLiquidityFlag(coverage)).toBe("unchecked");
  expect(solanaLiquidityFlag({ ...coverage, liquidityUsd: { value: SOLANA_LIQUIDITY_FLOOR_USD, reason: null } })).toBeNull();
});
