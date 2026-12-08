import type { Asset, Question } from "../core/types";
import { HOUSE_IDS, HOUSE_MINTS } from "../market/discovery";
import type { CommittedRound, NamedAsset } from "../reader";

const key = (name: string) => name.trim().replace(/^\$/, "").toLowerCase();
export const FUND_TICKERS = [
  "ARKB", "BITB", "ETHA", "FBTC", "FETH", "GBTC", "IBIT",
  "IVV", "QQQ", "SPY", "VOO", "VTI", "VT",
] as const;
const fundTickers = new Set(FUND_TICKERS.map(key));

export type RegistryMatch = { assetId: string; match: "contract" | "name" | "ticker" | "ambiguous" };

export interface MarketRegistry {
  lookup(
    assets: ReadonlyMap<string, Asset>,
    name: Pick<NamedAsset, "name" | "symbol" | "contract">,
    questionId: string,
  ): RegistryMatch | null;
}

export function snapshotAssets({ universe, candidates }: CommittedRound["market"]): Map<string, Asset> {
  const assets = new Map<string, Asset>();
  // Keep the earlier market figures and fill metadata from enriched committed entries.
  for (const asset of [...universe.global, ...universe.solana, ...universe.basket, ...(candidates?.assets ?? [])]) {
    const first = assets.get(asset.id);
    assets.set(asset.id, first ? {
      ...first, categories: first.categories ?? asset.categories, homeChain: first.homeChain ?? asset.homeChain,
      solanaMint: first.solanaMint ?? asset.solanaMint,
    } : asset);
  }
  return assets;
}

const houseLabel = (label: string) => /^(?:stonks|stnk)(?:\s*\(\$?(?:stonks|stnk)\))?$/.test(key(label));

export function isHouseAsset(asset: Pick<Asset, "id" | "name" | "symbol" | "solanaMint">): boolean {
  return HOUSE_IDS.has(asset.id) || HOUSE_MINTS.has(asset.solanaMint ?? "")
    || houseLabel(asset.name) || houseLabel(asset.symbol);
}

export function trackingInputs({ universe, candidates }: CommittedRound["market"]) {
  const extra = [...universe.basket, ...(candidates?.assets ?? [])];
  const extraRanks = new Map<string, number | null>();
  for (const { id, rank } of extra) {
    if (extraRanks.get(id) == null) extraRanks.set(id, rank);
  }
  const listings = [...universe.global, ...universe.solana, ...(universe.trending ?? []), ...extra];
  const excludedIds = new Set(listings.filter(asset => isHouseAsset({ ...asset,
    solanaMint: "solanaMint" in asset && typeof asset.solanaMint === "string" ? asset.solanaMint : null,
  })).map(asset => asset.id));
  return { universe, extraRanks, excludedIds };
}

export function isHouseName(name: NamedAsset): boolean {
  return houseLabel(name.name) || houseLabel(name.symbol ?? "") || HOUSE_MINTS.has(name.contract ?? "");
}

export function isHouseQuestion(question: Question, snapshot: ReadonlyMap<string, Asset>): boolean {
  if (question.group !== "verdict") return question.group === "house";
  const assetId = question.id.replace(/^verdict-/, "");
  const asset = snapshot.get(assetId);
  return HOUSE_IDS.has(assetId) || (!!asset && isHouseAsset(asset));
}

export const snapshotRegistry: MarketRegistry = {
  lookup(snapshot, name, questionId) {
    const assets = [...snapshot.values()].filter(asset => questionId !== "open-stocks"
      || (asset.solanaMint && asset.categories?.some(category => /\btokenized[ -](?:stocks?|equities)\b/i.test(category))));
    const named = key(name.name);
    const ticker = name.symbol === null ? null : key(name.symbol);
    const fund = /\b(?:fund|etf|trust)\b/i.test(named) || fundTickers.has(named)
      || (ticker !== null && fundTickers.has(ticker));
    if (!fund && name.contract !== null) {
      const contracts = assets.filter(asset => asset.solanaMint === name.contract);
      return contracts.length === 1 ? { assetId: contracts[0]!.id, match: "contract" } : null;
    }
    const byName = assets.filter(asset => key(asset.name) === named);
    const exact = byName.filter(asset => ticker === null || key(asset.symbol) === ticker);
    if (exact.length === 1) return { assetId: exact[0]!.id, match: "name" };
    if (fund) return null;
    if (byName.length && (!exact.length || ticker === null)) return null;
    const matches = exact.length ? exact : assets.filter(asset => key(asset.symbol) === (ticker ?? named));
    if (matches.length <= 1) return matches[0] ? { assetId: matches[0].id, match: "ticker" } : null;
    matches.sort((a, b) => (b.marketCapUsd ?? -1) - (a.marketCapUsd ?? -1));
    const [largest, next] = matches;
    return largest?.marketCapUsd != null && largest.marketCapUsd > (next?.marketCapUsd ?? -1)
      ? { assetId: largest.id, match: "ambiguous" } : null;
  },
};
