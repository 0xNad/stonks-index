export const ONCHAIN_SCHEMA = "stonks-index/onchain-coverage/2";
export const SOLANA_LIQUIDITY_FLOOR_USD = 200_000;
const DAY_MS = 86_400_000;
const NEW_POOL_DAYS = 30;

const missingReasons = ["not-available-on-tier", "not-returned", "request-failed", "rate-limited", "no-pools"] as const;
const mintFailures = ["no-solana-mint", "coin-not-found", "not-available-on-tier", "request-failed", "rate-limited"] as const;
export type MissingCoverage = typeof missingReasons[number];
export type MissingMint = typeof mintFailures[number];
export type CoverageValue<T extends string | number | boolean = number> = { value: T; reason: null } | { value: null; reason: MissingCoverage };
export type PoolList = "complete" | "capped" | MissingCoverage;

export interface OnchainMetrics {
  liquidityUsd: CoverageValue;
  volume24hUsd: CoverageValue;
  poolCount: CoverageValue;
  holderCount: CoverageValue;
  poolCreatedAt: CoverageValue<string>;
  mintAuthority: CoverageValue<boolean>;
  freezeAuthority: CoverageValue<boolean>;
  honeypot: CoverageValue<boolean | "unknown">;
  poolList: PoolList;
}

export type CoverageMint =
  | { value: string; source: "snapshot" | "coin-details"; reason: null }
  | { value: null; source: null; reason: MissingMint };

export interface AssetCoverage {
  homeChain: string | null;
  mint: CoverageMint;
  metrics: OnchainMetrics | null;
}

export interface DatedCoverage extends AssetCoverage {
  capturedAt: string;
}

export interface CoverageRequests {
  attempted: number;
  succeeded: number;
}

export interface CoverageFile {
  schema: typeof ONCHAIN_SCHEMA;
  roundId: string;
  marketSha256: string;
  capturedAt: string;
  requests: CoverageRequests;
  candidateIds?: string[];
  readingsSha256?: string | null;
  assets: Record<string, AssetCoverage>;
}

export type SolanaLiquidityFlag = "unchecked" | "thin";

export function solanaCoverageApplies(asset: { id: string; homeChain?: string | null }, namedForSolana: boolean) {
  // An answer to the Solana question is reason to show a gap, never evidence of home chain or mint.
  return asset.homeChain === "solana" || (!asset.homeChain && namedForSolana && asset.id !== "solana");
}

export function isSolanaMint(value: unknown): value is string {
  return typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
}

export function coverageValue<T extends string | number | boolean>(value: T | null, reason: MissingCoverage = "not-returned"): CoverageValue<T> {
  return value === null ? { value: null, reason } : { value, reason: null };
}

export function missingMetrics(reason: MissingCoverage): OnchainMetrics {
  const missing = { value: null, reason } as const;
  return { liquidityUsd: missing, volume24hUsd: missing, poolCount: missing, holderCount: missing, poolList: reason,
    poolCreatedAt: missing, mintAuthority: missing, freezeAuthority: missing, honeypot: missing };
}

export function datedCoverage(file: CoverageFile | null | undefined, assetId: string): DatedCoverage | null {
  if (!file || !Object.hasOwn(file.assets, assetId)) return null;
  return { ...file.assets[assetId]!, capturedAt: file.capturedAt };
}

export function poolAge(createdAt: CoverageValue<string>, capturedAt: string) {
  if (createdAt.value === null) return { days: { value: null, reason: createdAt.reason }, newPool: null };
  const ageDays = (Date.parse(capturedAt) - Date.parse(createdAt.value)) / DAY_MS;
  if (!Number.isFinite(ageDays) || ageDays < 0) return { days: coverageValue<number>(null), newPool: null };
  return { days: coverageValue(ageDays), newPool: ageDays < NEW_POOL_DAYS };
}

export function solanaLiquidityFlag(metrics?: OnchainMetrics | null): SolanaLiquidityFlag | null {
  const liquidity = metrics?.liquidityUsd.value;
  if (liquidity == null) return "unchecked";
  if (liquidity >= SOLANA_LIQUIDITY_FLOOR_USD) return null;
  return metrics?.poolList === "complete" ? "thin" : "unchecked";
}

function isValue<T extends string | number | boolean>(field: CoverageValue<T> | undefined, valid: (value: T) => boolean): boolean {
  return !!field && (field.reason === null ? field.value !== null && valid(field.value)
    : field.value === null && missingReasons.includes(field.reason));
}

const nonnegative = (value: number) => Number.isFinite(value) && value >= 0;
const count = (value: number) => Number.isSafeInteger(value) && value >= 0;

export function isOnchainMetrics(input: unknown): input is OnchainMetrics {
  if (!input || typeof input !== "object") return false;
  const value = input as OnchainMetrics;
  return ["complete", "capped", ...missingReasons].includes(value.poolList)
    && isValue(value.liquidityUsd, nonnegative) && isValue(value.volume24hUsd, nonnegative)
    && isValue(value.poolCount, count) && isValue(value.holderCount, count)
    && isValue(value.poolCreatedAt, at => typeof at === "string" && Number.isFinite(Date.parse(at))
      && new Date(at).toISOString() === at)
    && isValue(value.mintAuthority, reported => typeof reported === "boolean")
    && isValue(value.freezeAuthority, reported => typeof reported === "boolean")
    && isValue(value.honeypot, flag => typeof flag === "boolean" || flag === "unknown");
}

export function isAssetCoverage(input: unknown): input is AssetCoverage {
  if (!input || typeof input !== "object") return false;
  const { homeChain, mint, metrics } = input as AssetCoverage;
  if (!(homeChain === null || (typeof homeChain === "string" && homeChain)) || !mint) return false;
  if (mint.value === null) return mint.source === null && mintFailures.includes(mint.reason) && metrics === null;
  return isSolanaMint(mint.value) && (mint.source === "snapshot" || mint.source === "coin-details")
    && mint.reason === null && (homeChain && homeChain !== "solana" ? metrics === null : isOnchainMetrics(metrics));
}

export function isCoverageRequests(input: CoverageRequests | undefined): input is CoverageRequests {
  return !!input && count(input.attempted) && count(input.succeeded) && input.succeeded <= input.attempted;
}
