import type { Asset, MarketUniverse } from "../core/types";

export interface MarketData {
  /** How long a full capture may need on this access tier; callers default to two minutes. */
  readonly captureBudgetMs?: number;
  capture(basketIds: readonly string[], signal: AbortSignal): Promise<MarketUniverse>;
  candidates(universe: MarketUniverse, texts: readonly string[], signal: AbortSignal): Promise<{
    assets: Asset[];
    unresolved: string[];
    missing: string[];
  }>;
}

export interface RegistryQuery {
  name?: string | null;
  symbol?: string | null;
  /** An explicit Solana mint takes precedence and is matched case-sensitively. */
  contract?: string | null;
  tokenizedStock?: boolean;
}

export type RegistryResolution =
  | { status: "resolved"; assetId: string; match: "contract" | "name" | "ticker"; tokenizedStock?: true }
  | { status: "unresolved"; reason: "not-found" | "conflicting-name-and-symbol" | "unavailable" }
  | { status: "unresolved"; reason: "ambiguous"; candidateIds: string[] };

export interface DailyClose {
  date: string;
  priceUsd: number;
}

export interface PricePoint {
  timestamp: number;
  priceUsd: number;
}

export type CoinDetailsFailure = "coin-not-found" | "not-available-on-tier" | "request-failed" | "rate-limited";

export type CoinDetails =
  | { asset: Pick<Asset, "id" | "name" | "symbol" | "homeChain" | "solanaMint">; reason: null }
  | { asset: null; reason: CoinDetailsFailure };

export interface MarketRegistry {
  /** Resolve one directory snapshot, with one result per input in the same order. */
  resolve(queries: readonly RegistryQuery[], signal: AbortSignal): Promise<RegistryResolution[]>;
  coinDetails(assetId: string, signal: AbortSignal): Promise<CoinDetails>;
  /** Inclusive YYYY-MM-DD UTC dates. A close is the following midnight's USD price. Missing days are omitted. */
  priceHistory(assetId: string, from: string, to: string, signal: AbortSignal): Promise<DailyClose[]>;
  /** Inclusive UTC milliseconds. Uses the provider's automatic range granularity. */
  priceRange(assetId: string, from: number, to: number, signal: AbortSignal): Promise<PricePoint[]>;
}
