import type { AssetPageData } from "../../src/core/asset-page";
import type { Attention } from "../../src/core/attention";
import { BADGE_LABEL } from "../../src/core/badges";
import type { BadgeEntry } from "../../src/core/badges";
import type { HomeData } from "../../src/core/home";
import { todaysRead } from "../../src/core/home-read";
import { comparisonGap } from "../../src/core/round-comparison";
import type { VisibilityRound } from "../../src/core/visibility";
import { formatPercent } from "./asset-display";
import { boardTopPicks } from "./board-top-picks";

export const homeTitle = "What are AI models telling people to buy?";
export const homeDescription = "A daily public record of what AI models tell people to buy.";
export const visibilityTitle = "AI visibility";
export const visibilityDescription = "See which tracked coins AI models named or picked, by market-cap rank and on Solana.";

export function homeShareDescription(home: HomeData): string {
  return todaysRead(home)[0] ?? homeDescription;
}

export type ShareContent = {
  heading: string;
  eyebrow?: string;
  detail?: string;
  attentionLine?: string;
  picks?: { ticker: string; agreement: string }[];
  index?: { value: string; band: string | null };
};

function pendingRound(sequence: number) {
  return `Round ${sequence} on the record · readings pending`;
}

export function homeShare({ round, board }: HomeData, attention?: Attention): ShareContent {
  if (!round) return { heading: homeTitle, detail: "No committed rounds yet · readings pending" };
  const eyebrow = `${round.roundId} UTC`;
  if (!board) return { heading: homeTitle, eyebrow, detail: pendingRound(round.sequence) };
  const picks = boardTopPicks(board).map(({ row, agreement }) => ({
    ticker: row.asset.symbol.toUpperCase(), agreement: agreement.label,
  }));
  const { value, band } = board.index;
  const previousDate = attention?.before?.roundId;
  const newNames = previousDate && attention?.after?.roundId === round.roundId
    ? attention.movers.newlyNamed.slice(0, 2).map(({ symbol }) => symbol.toUpperCase()) : [];
  return {
    heading: homeTitle, eyebrow, picks,
    detail: picks.length ? undefined : "No resolved majority picks in the analyzed open answers.",
    ...(previousDate && newNames.length > 0 && {
      attentionLine: [`New in AI answers: ${newNames.join(", ")} · vs ${previousDate}.`,
        comparisonGap(round.roundId, previousDate)].filter(Boolean).join(" "),
    }),
    index: value === null ? undefined : { value: value.toFixed(1), band },
  };
}

export function visibilityShare(round?: VisibilityRound): ShareContent {
  if (!round) return { heading: visibilityTitle, detail: "No committed rounds yet · readings pending" };
  const eyebrow = `${round.roundId} UTC`;
  if (!round.readingReady) return { heading: visibilityTitle, eyebrow, detail: pendingRound(round.sequence) };
  if (!round.openAnswers) return { heading: visibilityTitle, eyebrow, detail: "No analyzed open answers in this round." };
  return { heading: `${round.summary.named} of ${round.summary.tracked} tracked coins named in open answers`, eyebrow };
}

export function assetShare(asset: AssetPageData, badge?: BadgeEntry, pending?: HomeData["round"]): ShareContent {
  const { change7dPct } = asset.market;
  return {
    heading: asset.name, eyebrow: asset.symbol.toUpperCase(),
    detail: [
      pending ? pendingRound(pending.sequence) : badge ? `${BADGE_LABEL} · ${badge.message}` : "AI visibility unavailable",
      typeof change7dPct === "number" ? `Prior 7-day move ${formatPercent(change7dPct / 100)}` : undefined,
    ].filter(Boolean).join(" · "),
  };
}

export function shareImageAlt(content: ShareContent): string {
  const { heading, eyebrow, detail, picks, index, attentionLine } = content;
  return [heading, eyebrow, detail,
    ...(picks ?? []).map(({ ticker, agreement }) => `${ticker} ${agreement}`),
    attentionLine,
    index && [`Stonks Index ${index.value}`, index.band].filter(Boolean).join(" · "),
    "Not advice",
  ].filter(Boolean).join(" · ");
}
