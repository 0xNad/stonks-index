import type CoinGecko from "@coingecko/coingecko-typescript";
import { APIError } from "@coingecko/coingecko-typescript";
import type { ListGetResponse } from "@coingecko/coingecko-typescript/resources/coins/list";
import type { CoinDetailsFailure, DailyClose, MarketRegistry, RegistryQuery, RegistryResolution } from "../index";

const DAY_MS = 86_400_000;

const nameKey = (value: string | null | undefined) => value?.trim().toLowerCase() ?? "";
const symbolKey = (value: string | null | undefined) => nameKey(value).replace(/^\$/, "");

export function fetchCoinDetails(client: CoinGecko, id: string, signal: AbortSignal, maxRetries?: number) {
  return client.coins.getID(id, {
    localization: false, tickers: false, market_data: false, community_data: false, developer_data: false,
    sparkline: false,
  }, maxRetries === undefined ? { signal } : { signal, maxRetries });
}

function detailsFailure(error: unknown): CoinDetailsFailure {
  const status = error instanceof APIError ? error.status : undefined;
  switch (status) {
    case 404: return "coin-not-found";
    case 429: return "rate-limited";
    case 401:
    case 403: return "not-available-on-tier";
    default: return "request-failed";
  }
}

function uniqueMatch(rows: ListGetResponse, match: "contract" | "name" | "ticker", stock?: boolean): RegistryResolution {
  const ids = [...new Set(rows.map(row => row.id))].sort();
  if (!ids.length) return { status: "unresolved", reason: "not-found" };
  if (ids.length > 1) return { status: "unresolved", reason: "ambiguous", candidateIds: ids };
  return { status: "resolved", assetId: ids[0]!, match, ...(stock ? { tokenizedStock: true } : {}) };
}

async function resolveQuery(directory: ListGetResponse, query: RegistryQuery, isStock: (id: string) => Promise<boolean>) {
  async function eligible(candidates: ListGetResponse) {
    if (!query.tokenizedStock) return candidates;
    const stocks: ListGetResponse = [];
    for (const candidate of candidates) {
      if (candidate.platforms?.solana && await isStock(candidate.id)) stocks.push(candidate);
    }
    return stocks;
  }

  if (query.contract != null) {
    const mint = query.contract.trim();
    const contracts = directory.filter(row => mint && row.platforms?.solana === mint);
    return uniqueMatch(await eligible(contracts), "contract", query.tokenizedStock);
  }
  const name = nameKey(query.name);
  const explicitSymbol = symbolKey(query.symbol);
  const named = await eligible(directory.filter(row => name && nameKey(row.name) === name));
  if (!named.length) {
    const symbol = explicitSymbol || symbolKey(query.name);
    const tickers = directory.filter(row => symbol && symbolKey(row.symbol) === symbol);
    return uniqueMatch(await eligible(tickers), "ticker", query.tokenizedStock);
  }
  const exact = explicitSymbol ? named.filter(row => symbolKey(row.symbol) === explicitSymbol) : named;
  return exact.length ? uniqueMatch(exact, "name", query.tokenizedStock)
    : { status: "unresolved", reason: "conflicting-name-and-symbol" } as const;
}

function utcDay(date: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const time = Date.parse(date);
    if (Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date) return time;
  }
  throw new RangeError("Price history dates must be valid YYYY-MM-DD UTC dates");
}

async function optional<T>(request: PromiseLike<T>, signal: AbortSignal): Promise<T | null> {
  try { return await request; }
  catch { signal.throwIfAborted(); return null; }
}

export function coinGeckoRegistry(client: CoinGecko): MarketRegistry {
  return {
    async resolve(queries, signal) {
      if (!queries.length) return [];
      const directory = await optional(client.coins.list.get({ include_platform: true }, { signal }), signal);
      if (!Array.isArray(directory) || !directory.length || !directory.every(row => row && typeof row.id === "string"
        && row.id.trim() && typeof row.name === "string" && typeof row.symbol === "string")) {
        return queries.map(() => ({ status: "unresolved", reason: "unavailable" }));
      }
      const stocks = new Map<string, boolean>();
      async function isStock(id: string) {
        const cached = stocks.get(id);
        if (cached !== undefined) return cached;
        const coin = await fetchCoinDetails(client, id, signal);
        if (coin?.id !== id || !Array.isArray(coin.categories)) throw new Error("CoinGecko stock categories unavailable");
        const listed = coin.categories.some(category => /\btokenized[ -](?:stocks?|equities)\b/i.test(category));
        stocks.set(id, listed);
        return listed;
      }
      const results: RegistryResolution[] = [];
      for (const query of queries) {
        signal.throwIfAborted();
        results.push(await optional(resolveQuery(directory, query, isStock), signal)
          ?? { status: "unresolved", reason: "unavailable" });
      }
      return results;
    },

    async coinDetails(assetId, signal) {
      try {
        const coin = await fetchCoinDetails(client, assetId, signal, 0);
        if (coin?.id !== assetId || typeof coin.name !== "string" || typeof coin.symbol !== "string"
          || (coin.asset_platform_id != null && typeof coin.asset_platform_id !== "string")) {
          return { asset: null, reason: "request-failed" };
        }
        return { reason: null, asset: {
          id: coin.id, name: coin.name, symbol: coin.symbol,
          homeChain: coin.asset_platform_id || null, solanaMint: coin.platforms?.solana || null,
        } };
      } catch (error) {
        signal.throwIfAborted();
        return { asset: null, reason: detailsFailure(error) };
      }
    },

    async priceHistory(assetId, from, to, signal) {
      const start = utcDay(from);
      const end = utcDay(to);
      if (end < start) throw new RangeError("Price history end precedes start");
      const { prices } = await client.coins.marketChart.getRange(assetId, {
        vs_currency: "usd", interval: "daily", precision: "full", from: String(start / 1_000),
        to: String((end + DAY_MS) / 1_000 + 1),
      }, { signal });
      if (!Array.isArray(prices)) throw new Error("CoinGecko price history unavailable");
      const closes = new Map<number, number | null>();
      for (const point of prices) {
        if (!Array.isArray(point)) continue;
        const [timestamp, price] = point;
        if (typeof timestamp !== "number" || timestamp % DAY_MS !== 0 || timestamp <= start || timestamp > end + DAY_MS
          || typeof price !== "number" || !Number.isFinite(price) || price < 0) continue;
        closes.set(timestamp, !closes.has(timestamp) || closes.get(timestamp) === price ? price : null);
      }
      const history: DailyClose[] = [];
      for (const [timestamp, priceUsd] of [...closes].sort(([a], [b]) => a - b)) {
        if (priceUsd !== null) history.push({ date: new Date(timestamp - DAY_MS).toISOString().slice(0, 10), priceUsd });
      }
      return history;
    },

    async priceRange(assetId, from, to, signal) {
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to < from) {
        throw new RangeError("Invalid price range");
      }
      const { prices } = await client.coins.marketChart.getRange(assetId, {
        vs_currency: "usd", precision: "full", from: String(Math.floor(from / 1_000) - 1),
        to: String(Math.floor(to / 1_000) + 1),
      }, { signal });
      if (!Array.isArray(prices)) throw new Error("CoinGecko price history unavailable");
      return prices.flatMap(point => {
        if (!Array.isArray(point)) return [];
        const [timestamp, priceUsd] = point;
        if (typeof timestamp !== "number" || !Number.isSafeInteger(timestamp) || timestamp < from || timestamp > to
          || typeof priceUsd !== "number" || !Number.isFinite(priceUsd) || priceUsd <= 0) return [];
        return [{ timestamp, priceUsd }];
      });
    },
  };
}
