import type { Asset } from "../core/types";

export const BASE_ASSETS = ["bitcoin", "ethereum", "solana"];
export const HOUSE_IDS = new Set(["stonks", "stnk"]);
export const HOUSE_MINTS = new Set([
  "43VWkd99HjqkhFTZbWBpMpRhjG469nWa7x7uEsgSH7We",
  "stonksUpymwbn1rBBpZmd1u92ydJ2asGw1y7capGMzW",
]);

/** Basket eligibility: issued on Solana (CoinGecko home chain), not the house token, and not a claim on other assets:
 * stablecoins, wrapped, staked and liquidity-pool tokens, tokenized real-world assets, and tokens that trade like a dollar. */
export function eligible(asset: Asset): boolean {
  return asset.homeChain === "solana" && !dollarLike(asset) && !!asset.categories?.length && asset.marketCapUsd !== null && asset.marketCapUsd > 0
    && !HOUSE_IDS.has(asset.id) && !HOUSE_MINTS.has(asset.solanaMint ?? "")
    && !asset.categories.some(category => /stablecoin|wrapped[- ]tokens?\b|\bstaked\b|liquid (?:re)?staking tokens?\b|rehypothecat|\blp tokens?\b|liquidity provider|\btokeni[sz]ed\b|real[- ]world assets?|\brwa\b/i.test(category));
}

/** Priced $0.90 to $1.30 and moved under 1% in seven days: dollar products that CoinGecko may file under generic categories. */
export function dollarLike(asset: Pick<Asset, "priceUsd" | "change7dPct">): boolean {
  return asset.priceUsd !== null && asset.priceUsd >= 0.9 && asset.priceUsd <= 1.3
    && asset.change7dPct !== null && Math.abs(asset.change7dPct) < 1;
}

interface Listing {
  id: string;
  name: string;
  symbol: string;
  platforms?: Record<string, string | null>;
}

const words = (value: string) => value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const MINT = /(?<![\p{L}\p{N}])[1-9A-HJ-NP-Za-km-z]{32,44}(?![\p{L}\p{N}])/gu;

export function discover(texts: readonly string[], listings: readonly Listing[], knownIds: ReadonlySet<string>) {
  const names = new Set<string>();
  const tickers = new Set<string>();
  const mints = new Set<string>();
  for (const text of texts) {
    const tokens = words(text);
    for (let index = 0; index < tokens.length; index++) {
      let name = "";
      for (let length = 1; length <= 6 && index + length <= tokens.length; length++) {
        name += (length === 1 ? "" : " ") + tokens[index + length - 1]!;
        if (name.length >= 4) names.add(name);
      }
    }
    for (const match of text.matchAll(/\$([A-Za-z][A-Za-z0-9]{1,9})\b|\(([A-Z][A-Z0-9]{1,9})\)/g)) {
      tickers.add((match[1] ?? match[2]!).toLowerCase());
    }
    for (const mint of text.match(MINT) ?? []) mints.add(mint);
  }

  const matchedMints = new Set<string>();
  const byMint = new Set<string>();
  const byName = new Set<string>();
  const byTicker = new Set<string>();
  for (const listing of listings) {
    const mint = listing.platforms?.solana;
    if (mint && mints.has(mint)) {
      matchedMints.add(mint);
      if (!knownIds.has(listing.id)) byMint.add(listing.id);
    } else if (!knownIds.has(listing.id)) {
      if (names.has(words(listing.name).join(" "))) byName.add(listing.id);
      else if (tickers.has(listing.symbol.toLowerCase())) byTicker.add(listing.id);
    }
  }
  const ids = [...new Set([...Array.from(byMint).sort(), ...Array.from(byName).sort(), ...Array.from(byTicker).sort()])];
  return { ids, mints: Array.from(mints).filter(mint => !matchedMints.has(mint)).sort() };
}
