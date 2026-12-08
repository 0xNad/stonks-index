import type { AssetQuote } from "../../src/core/asset-page";
import type { BadgeEntry } from "../../src/core/badges";
import type { VisibilityAsset } from "../../src/core/visibility";

export type TokenDetail = { asset: VisibilityAsset; hasAssetPage: boolean; badge?: BadgeEntry };
export type AssetQuoteSummary = Omit<AssetQuote, "answer">;
export type FullAnswer = Pick<AssetQuote, "answer">;

export const tokenDetailsDirectory = "token-details";
export const answerTextDirectory = "answer-text";

export function tokenDetailPath(roundId: string, id: string) {
  return `${tokenDetailsDirectory}/${roundId}/${id}.json`;
}

export function answerTextPath(roundId: string, slotId: string) {
  return `${answerTextDirectory}/${roundId}/${slotId}.json`;
}
