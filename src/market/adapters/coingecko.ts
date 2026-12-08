import { setTimeout as sleep } from "node:timers/promises";
import CoinGecko from "@coingecko/coingecko-typescript";
import type { MarketGetParams, MarketGetResponse } from "@coingecko/coingecko-typescript/resources/coins/markets";
import type { Asset, MarketUniverse } from "../../core/types";
import { BASE_ASSETS, discover, eligible, HOUSE_IDS } from "../discovery";
import type { MarketData, MarketRegistry } from "../index";
import { coinGeckoRegistry, fetchCoinDetails } from "./coingecko-record";

const isoNow = () => new Date().toISOString();
const CONTRACT_LIMIT = 12;
const CANDIDATE_LIMIT = 60;
const REQUEST_TIMEOUT_MS = 15_000;

function marketAsset(row: MarketGetResponse[number], fetchedAt: string, solanaMint: string | null): Asset {
  return {
    id: row.id, name: row.name, symbol: row.symbol, rank: row.market_cap_rank ?? null,
    priceUsd: row.current_price ?? null, marketCapUsd: row.market_cap ?? null, volumeUsd: row.total_volume ?? null,
    change7dPct: row.price_change_percentage_7d_in_currency ?? null,
    categories: null, homeChain: null, solanaMint, fetchedAt,
  };
}

/** "public" is CoinGecko's keyless endpoint: same data as demo, lower rate limit. */
export type CoinGeckoAccess = { tier: "public" } | { tier: "demo" | "pro"; key: string };

/** Keyless calls are spaced out rather than retried into long Retry-After waits (it answered 429, Retry-After 55). */
export const PUBLIC_GAP_MS = 20_000;
/** A first capture picks the basket: about fifteen paced calls, plus a retry. */
export const PUBLIC_CAPTURE_MS = 8 * 60_000;

export function paced(request: typeof fetch, gapMs: number, now = Date.now): typeof fetch {
  let next = 0;
  let queue = Promise.resolve();
  return (async (input, init) => {
    const signal = init?.signal ?? undefined;
    const slot = queue.then(async () => {
      signal?.throwIfAborted();
      const wait = next - now();
      if (wait > 0) await sleep(wait, undefined, { signal });
      next = now() + gapMs;
    });
    queue = slot.catch(() => {});
    await slot;
    signal?.throwIfAborted();
    return request(input, init);
  }) as typeof fetch;
}

export function coinGecko(access: CoinGeckoAccess, request: typeof fetch = fetch): MarketData & MarketRegistry {
  const key = access.tier === "public" ? null : access.key;
  const publicFetch = paced(((input, init) => {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return request(input, { ...init, signal });
  }) as typeof fetch, PUBLIC_GAP_MS);
  const client = new CoinGecko({
    environment: access.tier === "pro" ? "pro" : "demo",
    baseURL: null,
    demoAPIKey: access.tier === "demo" ? key : null,
    proAPIKey: access.tier === "pro" ? key : null,
    // The SDK requires a key unless the header is explicitly omitted.
    defaultHeaders: access.tier === "public" ? { "x-cg-demo-api-key": null } : undefined,
    fetch: access.tier === "public" ? publicFetch : request,
    // The SDK starts its timeout before fetch enters the public queue.
    timeout: access.tier === "public" ? PUBLIC_CAPTURE_MS : REQUEST_TIMEOUT_MS,
    maxRetries: access.tier === "public" ? 2 : 0, logLevel: "off", fetchOptions: { redirect: "error" },
  });
  const baseParams = { vs_currency: "usd", price_change_percentage: "7d", order: "market_cap_desc", per_page: 250 } as const;

  async function markets(query: Partial<MarketGetParams>, signal: AbortSignal) {
    const rows = await client.coins.markets.get({ ...baseParams, ...query }, { signal });
    const fetchedAt = isoNow();
    return rows.map(row => marketAsset(row, fetchedAt, null));
  }

  async function details(asset: Asset, signal: AbortSignal): Promise<Asset> {
    const coin = await fetchCoinDetails(client, asset.id, signal);
    return {
      ...asset, categories: coin.categories ?? null, homeChain: coin.asset_platform_id ?? null,
      solanaMint: coin.platforms?.solana || asset.solanaMint,
    };
  }

  return {
    ...coinGeckoRegistry(client),
    captureBudgetMs: access.tier === "public" ? PUBLIC_CAPTURE_MS : undefined,
    async capture(basketIds, signal) {
      const capturedFrom = isoNow();
      const missing: string[] = [];
      const results = await Promise.allSettled([
        markets({ page: 1 }, signal),
        markets({ page: 2 }, signal),
        markets({ category: "solana-ecosystem" }, signal),
        client.search.trending.get(undefined, { signal }),
      ] as const);
      const [first, second, ecosystem, trend] = results;
      const global: Asset[] = [];
      for (const [index, response] of [first, second].entries()) {
        if (response.status === "fulfilled") global.push(...response.value);
        if (response.status === "rejected" || response.value.length < 250) missing.push(`global-page-${index + 1}`);
      }
      const solana = ecosystem.status === "fulfilled" ? ecosystem.value : [];
      if (solana.length < 250) missing.push("solana-ecosystem");
      const trending = trend.status === "fulfilled" && Array.isArray(trend.value.coins)
        ? trend.value.coins.map(({ item }) => ({ id: item.id, name: item.name, symbol: item.symbol })) : [];
      if (!trending.length) missing.push("trending");

      const all = new Map([...global, ...solana].map(asset => [asset.id, asset]));
      const required = basketIds.length ? basketIds : BASE_ASSETS;
      const absent = required.filter(id => !all.has(id));
      if (absent.length) {
        try {
          for (const asset of await markets({ ids: absent.join(",") }, signal)) all.set(asset.id, asset);
        } catch { /* the missing IDs are recorded below */ }
      }
      const selected: Asset[] = [];
      for (const id of required) {
        const asset = all.get(id);
        if (asset) selected.push(asset);
        else missing.push(`basket:${id}`);
      }

      if (!basketIds.length) {
        const ranked = solana.filter(asset => !BASE_ASSETS.includes(asset.id) && !HOUSE_IDS.has(asset.id))
          .sort((a, b) => (b.marketCapUsd ?? -1) - (a.marketCapUsd ?? -1) || (a.id < b.id ? -1 : 1));
        for (const asset of ranked) {
          if (selected.length >= 6 || signal.aborted) break;
          if (!asset.marketCapUsd) continue;
          try {
            const expanded = await details(asset, signal);
            if (!expanded.categories?.length) {
              missing.push(`basket-eligibility:${asset.id}`);
              break;
            }
            if (eligible(expanded)) selected.push(expanded);
          } catch {
            // Skipping an unknown higher-ranked token would change the basket selection rule.
            missing.push(`basket-eligibility:${asset.id}`);
            break;
          }
        }
      }

      const basket = await Promise.all(selected.map(async asset => {
        if (asset.categories !== null) return asset;
        try { return await details(asset, signal); }
        catch {
          missing.push(`asset-metadata:${asset.id}`);
          return asset;
        }
      }));
      return {
        source: "CoinGecko", capturedFrom, capturedTo: isoNow(), global, solana, trending, basket,
        missing: missing.sort(),
      } satisfies MarketUniverse;
    },

    async candidates(universe, texts, signal) {
      const missing: string[] = [];
      const knownIds = new Set([...universe.global, ...universe.solana, ...universe.basket].map(asset => asset.id));
      const listings = await client.coins.list.get({ include_platform: true }, { signal }).catch(() => {
        missing.push("candidate-directory");
        return [];
      });
      const { ids, mints } = discover(texts, listings, knownIds);
      const selected = ids.slice(0, CANDIDATE_LIMIT);
      const unresolved = ids.slice(CANDIDATE_LIMIT).map(id => `id:${id}`);
      const contractById = new Map<string, string>();
      for (const mint of mints.slice(0, CONTRACT_LIMIT)) {
        if (signal.aborted) { unresolved.push(`mint:${mint}`); continue; }
        try {
          const coin = await client.coins.contract.get(mint, { id: "solana" }, { signal });
          if (coin.id) contractById.set(coin.id, mint);
          else unresolved.push(`mint:${mint}`);
        } catch { unresolved.push(`mint:${mint}`); }
      }
      unresolved.push(...mints.slice(CONTRACT_LIMIT).map(mint => `mint:${mint}`));
      if (ids.length > CANDIDATE_LIMIT || mints.length > CONTRACT_LIMIT) missing.push("candidate-limit");

      const requested = [...new Set([...Array.from(contractById.keys()), ...selected, ...universe.trending.map(asset => asset.id)])]
        .filter(id => !knownIds.has(id));
      if (!requested.length) return { assets: [], unresolved: unresolved.sort(), missing };
      const assets = await markets({ ids: requested.join(",") }, signal).catch(() => {
        missing.push("candidate-market");
        return [];
      });
      const observed = new Set(assets.map(asset => asset.id));
      const mintById = new Map(listings.filter(coin => observed.has(coin.id)).map(coin => [coin.id, coin.platforms?.solana]));
      return {
        assets: assets.map(asset => ({ ...asset, solanaMint: contractById.get(asset.id) ?? mintById.get(asset.id) ?? null })),
        unresolved: [...unresolved, ...requested.filter(id => !observed.has(id)).map(id => `id:${id}`)].sort(),
        missing,
      };
    },
  };
}
