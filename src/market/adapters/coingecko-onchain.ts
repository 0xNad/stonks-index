import type { CoverageRequests, MissingCoverage, PoolList } from "../../core/onchain-coverage";
import { coverageValue, isSolanaMint, missingMetrics } from "../../core/onchain-coverage";
import type { OnchainSource } from "../onchain";
import { paced } from "./coingecko";

const ROOT = "https://api.geckoterminal.com/api/v2/networks/solana/tokens/";
const PAGE_SIZE = 20;
const MAX_PAGES = 10;
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Five requests per minute against the public API reference's approximate ten. */
const GECKOTERMINAL_GAP_MS = 12_000;

type RequestResult = { data: unknown; reason: null } | { data: null; reason: MissingCoverage };
type Pool = { address?: string; reserve_in_usd?: unknown; volume_usd?: { h24?: unknown }; pool_created_at?: unknown };
type TokenInfo = {
  address?: string;
  holders?: { count?: unknown };
  mint_authority?: unknown;
  freeze_authority?: unknown;
  is_honeypot?: unknown;
};

function creationTime(value: unknown): string | null {
  const time = typeof value === "string" && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function authority(value: unknown): boolean | null {
  if (typeof value !== "string") return null;
  const flag = value.toLowerCase();
  if (flag === "yes") return true;
  if (flag === "no") return false;
  if (!isSolanaMint(value)) return null;

  // Each leading Base58 "1" represents a zero byte. A Solana address decodes to 32 bytes.
  const digits = value.replace(/^1+/, "");
  let decoded = 0n;
  for (const digit of digits) decoded = decoded * 58n + BigInt(BASE58_ALPHABET.indexOf(digit));
  const significantBytes = decoded === 0n ? 0 : Math.ceil(decoded.toString(16).length / 2);
  return value.length - digits.length + significantBytes === 32 ? true : null;
}

function amount(input: unknown): number | null {
  const value = typeof input === "string" && input.trim() ? Number(input) : input;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** CoinGecko's public, keyless GeckoTerminal endpoints. A 429 ends requests for this capture. */
export function coinGeckoOnchain(request: typeof fetch = fetch, gapMs = GECKOTERMINAL_GAP_MS): OnchainSource {
  const send = paced(((input, init) => {
    const timeout = AbortSignal.timeout(15_000);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return request(input, { ...init, signal });
  }) as typeof fetch, gapMs);
  let limited = false;
  async function get(path: string, signal: AbortSignal, requests: CoverageRequests): Promise<RequestResult> {
    signal.throwIfAborted();
    if (limited) return { data: null, reason: "rate-limited" };
    requests.attempted++;
    try {
      const response = await send(ROOT + path, { signal, redirect: "error", headers: { accept: "application/json" } });
      if (response.status === 429) limited = true;
      if (!response.ok) {
        const reason = limited ? "rate-limited" :
          [401, 403].includes(response.status) ? "not-available-on-tier" : "request-failed";
        return { data: null, reason };
      }
      const body = await response.json() as { data?: unknown } | null;
      if (body && Object.hasOwn(body, "data")) return { data: body.data, reason: null };
    } catch {
      signal.throwIfAborted(); // Keep cancellation distinct from a provider gap.
    }
    return { data: null, reason: "request-failed" };
  }

  return {
    async forMint(mint, signal) {
      const requests = { attempted: 0, succeeded: 0 };
      if (!isSolanaMint(mint)) return { requests, metrics: missingMetrics("not-returned") };
      const pools = new Map<string, Pool>();
      let poolList: PoolList = "capped";
      let poolFailure: MissingCoverage | null = null;
      for (let page = 1; page <= MAX_PAGES; page++) {
        const result = await get(`${mint}/pools?page=${page}`, signal, requests);
        const rows = result.data as { attributes?: Pool }[] | null;
        if (!Array.isArray(rows) || rows.some(row => typeof row?.attributes?.address !== "string" || !row.attributes.address)) {
          poolFailure = result.reason ?? "request-failed";
          poolList = poolFailure;
          break;
        }
        requests.succeeded++;
        const before = pools.size;
        for (const { attributes } of rows) {
          if (!pools.has(attributes!.address!)) pools.set(attributes!.address!, attributes!);
        }
        if (pools.size - before !== rows.length) {
          poolFailure = "request-failed";
          poolList = poolFailure;
          break;
        }
        if (rows.length < PAGE_SIZE) {
          poolList = "complete";
          break;
        }
      }

      let deepest: Pool | undefined;
      let liquidity: number | null = null;
      for (const pool of pools.values()) {
        const reserve = amount(pool.reserve_in_usd);
        if (reserve !== null && (liquidity === null || reserve > liquidity)) {
          deepest = pool;
          liquidity = reserve;
        }
      }
      // Missing reserves could conceal a deeper pool. Keep partial observations clearly marked.
      if (poolList === "complete" && [...pools.values()].some(pool => amount(pool.reserve_in_usd) === null)) poolList = "not-returned";
      const info = await get(`${mint}/info`, signal, requests);
      const token = info.data as { attributes?: TokenInfo } | null;
      const attributes = token?.attributes?.address === mint ? token.attributes : undefined;
      if (attributes) requests.succeeded++;
      const infoGap = attributes ? "not-returned" : info.reason ?? "request-failed";
      const count = attributes?.holders?.count;
      const holders = typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : null;
      const flag = attributes?.is_honeypot;
      const honeypot = typeof flag === "boolean" || flag === "unknown" ? flag : null;
      const poolGap = poolFailure ?? (pools.size === 0 && poolList === "complete" ? "no-pools" : "not-returned");
      return { requests, metrics: {
        liquidityUsd: coverageValue(liquidity, poolGap),
        volume24hUsd: coverageValue(amount(deepest?.volume_usd?.h24), poolGap),
        poolCount: coverageValue(pools.size || (!poolFailure ? 0 : null), poolFailure ?? "not-returned"),
        holderCount: coverageValue(holders, infoGap),
        poolCreatedAt: coverageValue(creationTime(deepest?.pool_created_at), poolGap),
        mintAuthority: coverageValue(authority(attributes?.mint_authority), infoGap),
        freezeAuthority: coverageValue(authority(attributes?.freeze_authority), infoGap),
        honeypot: coverageValue(honeypot, infoGap),
        poolList,
      } };
    },
  };
}
