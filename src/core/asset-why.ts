import type { AssetQuote } from "./asset-page";
import { verdictQuestionId } from "./verdict";

export type AssetWhyQuote = Pick<AssetQuote, "roundId" | "slotId" | "memberId" | "questionId" | "strength">;

/**
 * One answer per model from one round, as the reason behind the asset's read. A model's direct answer on the
 * asset comes first, then an answer that picked it, then an "if you must". Within a rank the first published
 * quote wins. Models without an answer naming the asset in that round are left out, never filled from older rounds.
 */
export function assetWhy<T extends AssetWhyQuote>(assetId: string, quotes: readonly T[], roundId: string | undefined,
  memberOrder: readonly string[]): T[] {
  if (!roundId) return [];
  const direct = verdictQuestionId(assetId);
  const rank = ({ questionId, strength }: T) => questionId === direct ? 0 : strength === "pick" ? 1 : 2;
  const best = new Map<string, T>();
  for (const quote of quotes) {
    if (quote.roundId !== roundId) continue;
    const current = best.get(quote.memberId);
    if (!current || rank(quote) < rank(current)) best.set(quote.memberId, quote);
  }
  return memberOrder.flatMap(id => best.get(id) ?? []);
}
