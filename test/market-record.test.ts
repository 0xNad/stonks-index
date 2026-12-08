import { expect, test } from "bun:test";
import { coinGecko, paced } from "../src/market/adapters/coingecko";

const credential = "synthetic-fixture";
const mint = "A".repeat(32);
const otherMint = "B".repeat(32);
const signal = () => new AbortController().signal;
const transport = (handle: (url: URL, headers: Headers) => Response) =>
  ((input, init) => Promise.resolve(handle(new URL(String(input)), new Headers(init?.headers)))) as typeof fetch;

const listings = [
  { id: "sample", name: "Sample Coin", symbol: "SMP", platforms: { solana: mint } },
  { id: "sample-other", name: "Other Coin", symbol: "SMP", platforms: { solana: otherMint } },
  { id: "same-name", name: "Sample Coin", symbol: "OTHER", platforms: {} },
  { id: "only-name", name: "Unique Coin", symbol: "UNQ", platforms: {} },
  { id: "only-name", name: "Unique Coin", symbol: "UNQ", platforms: {} },
];

test("the public registry uses one keyless directory and resolves only unique exact evidence", async () => {
  let calls = 0;
  const market = coinGecko({ tier: "public" }, transport((url, headers) => {
    calls++;
    expect(url.host).toBe("api.coingecko.com");
    expect(url.pathname).toBe("/api/v3/coins/list");
    expect(url.searchParams.get("include_platform")).toBe("true");
    expect(headers.has("x-cg-demo-api-key")).toBe(false);
    expect(headers.has("x-cg-pro-api-key")).toBe(false);
    return Response.json(listings);
  }));

  expect(await market.resolve([
    { name: " unique COIN " }, { name: "Sample Coin", symbol: "$smp" }, { symbol: "unq" },
    { name: "Other Coin", symbol: "other", contract: mint }, { contract: mint.toLowerCase(), symbol: "UNQ" },
    { name: "Sample Coin", symbol: "UNQ" }, { name: "Sample" }, { symbol: "SMP" }, { name: "Sample Coin" },
  ], signal())).toEqual([
    { status: "resolved", assetId: "only-name", match: "name" },
    { status: "resolved", assetId: "sample", match: "name" },
    { status: "resolved", assetId: "only-name", match: "ticker" },
    { status: "resolved", assetId: "sample", match: "contract" },
    { status: "unresolved", reason: "not-found" },
    { status: "unresolved", reason: "conflicting-name-and-symbol" },
    { status: "unresolved", reason: "not-found" },
    { status: "unresolved", reason: "ambiguous", candidateIds: ["sample", "sample-other"] },
    { status: "unresolved", reason: "ambiguous", candidateIds: ["same-name", "sample"] },
  ]);
  expect(calls).toBe(1);
});

test("duplicate mint listings stay unresolved even when one has the requested name", async () => {
  const market = coinGecko({ tier: "demo", key: credential }, transport(() => Response.json([
    ...listings, { ...listings[0], id: "sample-copy", name: "Sample Copy" },
  ])));
  expect(await market.resolve([{ name: "Sample Coin", contract: mint }], signal())).toEqual([
    { status: "unresolved", reason: "ambiguous", candidateIds: ["sample", "sample-copy"] },
  ]);
});

test("a failed or malformed directory records unavailability and a later batch can retry", async () => {
  let calls = 0;
  const market = coinGecko({ tier: "demo", key: credential }, transport(() => {
    calls++;
    if (calls === 1) return new Response(null, { status: 503 });
    if (calls === 2) return Response.json([...listings, null]);
    return Response.json(listings);
  }));
  const queries = [{ name: "Unique Coin" }];
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(await market.resolve(queries, signal())).toEqual([{ status: "unresolved", reason: "unavailable" }]);
  }
  expect(await market.resolve(queries, signal())).toEqual([{ status: "resolved", assetId: "only-name", match: "name" }]);
  await expect(market.resolve(queries, AbortSignal.abort())).rejects.toThrow();
  expect(calls).toBe(3);
});

test("stock lookup requires a Solana mint and a CoinGecko tokenized-stock category", async () => {
  let otherUnavailable = false;
  const readIds: string[] = [];
  const market = coinGecko({ tier: "demo", key: credential }, transport(url => {
    if (url.pathname.endsWith("/list")) return Response.json(listings);
    expect(url.searchParams.get("market_data")).toBe("false");
    const id = url.pathname.split("/").at(-1);
    if (id === "sample" || id === "sample-other") readIds.push(id);
    else throw new Error("Unexpected CoinGecko request");
    if (id === "sample-other" && otherUnavailable) return new Response(null, { status: 503 });
    return Response.json({ id, categories: id === "sample" ? ["Tokenized Stocks"] : ["Solana Ecosystem"] });
  }));

  expect(await market.resolve([
    { symbol: "SMP", tokenizedStock: true }, { contract: mint, tokenizedStock: true },
    { symbol: "UNQ", tokenizedStock: true },
  ], signal())).toEqual([
    { status: "resolved", assetId: "sample", match: "ticker", tokenizedStock: true },
    { status: "resolved", assetId: "sample", match: "contract", tokenizedStock: true },
    { status: "unresolved", reason: "not-found" },
  ]);
  expect(readIds).toEqual(["sample", "sample-other"]);
  otherUnavailable = true;
  expect(await market.resolve([{ symbol: "SMP", tokenizedStock: true }], signal())).toEqual([
    { status: "unresolved", reason: "unavailable" },
  ]);
});

test("price history returns sorted USD closes for inclusive UTC dates without filling gaps", async () => {
  const market = coinGecko({ tier: "public" }, transport((url, headers) => {
    expect(url.pathname).toBe("/api/v3/coins/sample/market_chart/range");
    expect(headers.has("x-cg-demo-api-key")).toBe(false);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      vs_currency: "usd", interval: "daily", precision: "full", from: String(Date.parse("2026-03-01") / 1_000),
      to: String(Date.parse("2026-03-07") / 1_000 + 1),
    });
    return Response.json({ prices: [
      [Date.parse("2026-03-07"), 7], [Date.parse("2026-03-01"), 1], [Date.parse("2026-03-02"), 2],
      [Date.parse("2026-03-02"), 2], [Date.parse("2026-03-03T23:59:59Z"), 3], [Date.parse("2026-03-04"), 4],
      [Date.parse("2026-03-04"), 44], [Date.parse("2026-03-05"), null], [String(Date.parse("2026-03-06")), 6],
      [Date.parse("2026-03-06"), 0], [Date.parse("2026-03-08"), 8],
    ] });
  }));
  expect(await market.priceHistory("sample", "2026-03-01", "2026-03-06", signal())).toEqual([
    { date: "2026-03-01", priceUsd: 2 }, { date: "2026-03-05", priceUsd: 0 }, { date: "2026-03-06", priceUsd: 7 },
  ]);
});

test("price history rejects invalid dates before making requests", async () => {
  let called = false;
  const market = coinGecko({ tier: "demo", key: credential }, transport(() => {
    called = true;
    return Response.json({ prices: [] });
  }));
  await expect(market.priceHistory("sample", "2026-02-29", "2026-03-01", signal())).rejects.toThrow(RangeError);
  await expect(market.priceHistory("sample", "2026-03-02", "2026-03-01", signal())).rejects.toThrow(RangeError);
  expect(called).toBe(false);
});

test("the public range adapter requests automatic granularity and keeps USD points inside the inclusive window", async () => {
  const from = Date.parse("2099-01-01T14:00:00Z");
  const to = Date.parse("2099-01-01T20:00:00Z");
  let calls = 0;
  const market = coinGecko({ tier: "public" }, transport((url, headers) => {
    calls++;
    expect(url.pathname).toBe("/api/v3/coins/sample/market_chart/range");
    expect(headers.has("x-cg-demo-api-key")).toBe(false);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      vs_currency: "usd", precision: "full", from: String(from / 1_000 - 1), to: String(to / 1_000 + 1),
    });
    return Response.json({ prices: [
      [from - 1, 2], [to, 4], [from, 3], [to + 1, 5], [from + 1, 0], [String(from + 2), 8], [from + 3, null],
    ] });
  }));
  expect(await market.priceRange("sample", from, to, signal())).toEqual([
    { timestamp: to, priceUsd: 4 }, { timestamp: from, priceUsd: 3 },
  ]);
  expect(calls).toBe(1);
});

const coin = { id: "sample", name: "Sample Coin", symbol: "SMP", asset_platform_id: "solana", platforms: { solana: mint } };

test("coin details reads only identity, home chain and Solana mint on the keyless tier", async () => {
  const calls: string[] = [];
  const market = coinGecko({ tier: "public" }, transport((url, headers) => {
    calls.push(url.pathname);
    expect(url.host).toBe("api.coingecko.com");
    expect(url.searchParams.get("market_data")).toBe("false");
    expect(headers.has("x-cg-demo-api-key")).toBe(false);
    return Response.json(coin);
  }));
  expect(await market.coinDetails("sample", signal())).toEqual({ reason: null, asset: {
    id: "sample", name: "Sample Coin", symbol: "SMP", homeChain: "solana", solanaMint: mint,
  } });
  expect(calls).toEqual(["/api/v3/coins/sample"]);
});

test.each([[404, "coin-not-found"], [429, "rate-limited"], [403, "not-available-on-tier"], [503, "request-failed"]] as const)(
  "coin details preserves the failure reason for status %i without retrying", async (status, reason) => {
    let calls = 0;
    const market = coinGecko({ tier: "public" }, transport(() => {
      calls++;
      return new Response(null, { status });
    }));
    expect(await market.coinDetails("sample", signal())).toEqual({ asset: null, reason });
    expect(calls).toBe(1);
  });

test("a canceled public queue slot does not reach the injected transport or block the next slot", async () => {
  const called: string[] = [];
  const request = paced(transport(url => {
    called.push(url.pathname);
    return Response.json({});
  }), 25);
  await request("https://example.test/first");
  const controller = new AbortController();
  const canceled = request("https://example.test/canceled", { signal: controller.signal });
  const next = request("https://example.test/next");
  controller.abort();
  await expect(canceled).rejects.toThrow();
  await next;
  expect(called).toEqual(["/first", "/next"]);
});
