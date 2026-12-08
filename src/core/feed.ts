import { topMajorityPicks } from "./board-agreement";
import type { BoardChangeLabel, boardAgreement } from "./board-agreement";
import { publicationOrigin } from "./public-origin";
import type { HomeBoard, HomeRound } from "./home";
import type { SolanaLiquidityFlag } from "./onchain-coverage";
import { comparisonText } from "./round-comparison";
import type { ComparisonDetails } from "./round-comparison";
import type { HomeRate } from "./home";
import type { PanelMember } from "./types";
import { xmlText } from "./xml";

export const FEED_SCHEMA = "stonks-index/feed/1";
export const FEED_JSON = "feed.json";
export const FEED_RSS = "feed.xml";
export const FEED_ATTRIBUTION = {
  coinGecko: "https://www.coingecko.com/en/api",
  geckoTerminal: "https://www.geckoterminal.com/",
} as const;

export interface FeedPick {
  assetId: string;
  ticker: string;
  coinGeckoId: string;
  solanaMint: string | null;
  agreement: ReturnType<typeof boardAgreement>;
  mindshare: number | null;
  change: BoardChangeLabel | null;
  matchedChange?: { before: HomeRate; after: HomeRate; smallSample: boolean };
  liquidityFlag?: SolanaLiquidityFlag;
}

export interface FeedRound extends HomeRound {
  proofLink: string;
  panel: Pick<PanelMember, "id" | "label" | "model">[];
  readingReady: boolean;
  previousRoundId: string | null;
  comparison?: ComparisonDetails;
  summary?: string[];
  index: Pick<HomeBoard["index"], "value" | "band">;
  questions: { id: string; text: string; picks: FeedPick[] }[];
}

export interface FeedPayload {
  schema: typeof FEED_SCHEMA;
  attribution: typeof FEED_ATTRIBUTION;
  rounds: FeedRound[];
}

function rssSummary(round: FeedRound, leading: readonly FeedPick[]): string {
  if (!round.readingReady) return "The round is on the record. Readings are pending.";
  const picks = leading.length
    ? `${leading.map(pick => `${pick.ticker} (${pick.agreement.label})`).join(", ")}.`
    : "No resolved majority picks.";
  const { value, band } = round.index;
  const index = value === null ? "Stonks Index unavailable." : `Stonks Index ${value.toFixed(1)} (${band}).`;
  const comparison = round.comparison;
  return `${picks} ${index}${comparison ? ` ${comparisonText(round, comparison.previous, comparison.models)}` : ""}`;
}

export function feedRss(feed: FeedPayload, siteOrigin?: string): string {
  const boardLink = xmlText(publicationOrigin(siteOrigin) + "/");
  const items = feed.rounds.map(round => {
    const leading = topMajorityPicks(round.questions.flatMap(question => question.picks));
    const title = leading.length ? leading.map(pick => pick.ticker).join(", ")
      : round.readingReady ? "No majority picks" : "Readings pending";
    return `    <item>
      <title>${xmlText(`Round ${round.sequence}: ${title}`)}</title>
      <description>${xmlText(`${rssSummary(round, leading)} Powered by CoinGecko. Not advice.`)}</description>
      <link>${boardLink}</link>
      <guid isPermaLink="false">${xmlText(`stonks-index/round/${round.roundId}`)}</guid>
      <pubDate>${new Date(round.committedAt).toUTCString()}</pubDate>
    </item>`;
  });
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<rss version="2.0">', "  <channel>",
    "    <title>Stonks Index</title>", `    <link>${boardLink}</link>`,
    "    <description>Daily majority picks from the Stonks Index board. Powered by CoinGecko. Not advice.</description>",
    ...items, "  </channel>", "</rss>", ""].join("\n");
}
