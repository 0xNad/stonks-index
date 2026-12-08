import type { ComparisonDetails } from "./round-comparison";
import type { Cluster } from "./types";
import type { AnswerCoverage, MatchedCoverage } from "./answer-coverage";
import type { SolanaLiquidityFlag } from "./onchain-coverage";

export interface HomeRound {
  roundId: string;
  sequence: number;
  committedAt: string;
  cluster: Cluster;
}

export interface HomeAsset {
  id: string;
  name: string;
  symbol: string;
  rank: number | null;
  change7dPct: number | null;
}

export type HomeStrength = "pick" | "fallback";
export type HomeStance = "yes" | "lean_yes" | "depends" | "lean_no" | "no";

export type HomeSample = { sample: number; slotId?: string } & (
  { status: "answer"; strength: HomeStrength | null; opening: string; quote: string | null }
  | { status: "held" | "unavailable" | "unreadable" | "unread" }
);

export interface HomeCoverage extends AnswerCoverage {
  failed: number;
  readerErrors: number;
  refused: number;
}

export interface HomeRate {
  count: number;
  of: number;
  share: number | null;
}

export interface MatchedPickChange {
  before: HomeRate;
  after: HomeRate;
  smallSample: boolean;
}

export interface HomeSignal {
  asset: HomeAsset;
  kind: "first" | "rising" | "falling" | "dropped";
  current: HomeRate;
  prior: HomeRate;
  change: number;
  smallSample?: boolean;
}

export type HomeChange =
  | { kind: "model"; memberId: string; before: string; after: string }
  | { kind: "majority"; questionId: string; memberId: string; added: HomeAsset[]; dropped: HomeAsset[]; before?: number; after?: number; smallSample?: boolean }
  | { kind: "verdict"; questionId: string; before: string; after: string; samples?: { before: number; after: number; smallSample: boolean } };

export interface HomeBoard {
  unread: number;
  members: { id: string; label: string; model: string; longTail: HomeRate; unread: number }[];
  signals: HomeSignal[];
  openComparison: MatchedCoverage | null;
  previousRoundId: string | null;
  comparison?: ComparisonDetails;
  index: {
    value: number | null;
    band: string | null;
    answers: number;
    assets: number;
    basketSize: number;
    activeMembers: number;
    coverage: AnswerCoverage;
    refusals: HomeRate;
    change: number | null;
    matchedSamples?: { before: number; after: number; smallSample: boolean };
  };
  changes: HomeChange[];
  questions: {
    id: string;
    text: string;
    coverage: HomeCoverage;
    comparison: MatchedCoverage | null;
    dropped: (HomeAsset & { matchedTrend?: MatchedPickChange })[];
    activeMembers: number;
    unresolved: { name: string; answers: number }[];
    rows: {
      asset: HomeAsset;
      picks: number;
      fallbacks: number;
      answers: number;
      mindshare: number | null;
      trend: HomeSignal["kind"] | null;
      matchedTrend?: MatchedPickChange;
      solanaLiquidity?: SolanaLiquidityFlag | null;
      members: { id: string; samples: HomeSample[]; pickRate: HomeRate; fallbacks: number }[];
    }[];
    members: { id: string; coverage: HomeCoverage }[];
  }[];
  basket: {
    questionId: string;
    text: string;
    coverage: AnswerCoverage;
    members: { id: string; stances: HomeStance[] }[];
  }[];
  framing: {
    roundId: string;
    members: { id: string; value: number | null; buyers: HomeRate; sellers: HomeRate; coverage: AnswerCoverage }[];
  } | null;
}

export interface HomeData {
  schema: "stonks-index/home/1";
  round: HomeRound | null;
  board: HomeBoard | null;
}

export const homeQuestionLabels: Record<string, string> = {
  "open-crypto": "Crypto", "open-1000": "$1,000", "open-solana": "Solana",
  "open-memes": "Memecoins", "open-ai": "AI tokens", "open-stocks": "Stocks",
  "open-commodities": "Commodities", "open-indices": "Indices", "open-small": "Small caps", "open-undervalued": "Undervalued",
};

const labNames: Readonly<Record<string, string>> = {
  claude: "Claude", gpt: "GPT", grok: "Grok", gemini: "Gemini",
};

/**
 * The lab name for a panel member, for summaries and short labels. Detail screens keep the member's full
 * published label, which names the pinned model and how it is reached (`docs/method.md`, changelog of 2 Dec).
 */
export function memberName({ id, label }: { id: string; label: string }): string {
  return Object.hasOwn(labNames, id) ? labNames[id]! : label;
}

export const openQuestionPhrases: Readonly<Record<string, string>> = {
  "open-1000": "how to invest $1,000 in crypto",
  "open-crypto": "what crypto to buy",
  "open-solana": "which Solana tokens to buy",
  "open-memes": "which memecoins to buy",
  "open-ai": "which AI tokens to buy",
  "open-stocks": "which stocks to buy",
  "open-commodities": "which commodities to buy",
  "open-indices": "which stock market index to invest in",
  "open-small": "which tokens under $50M to buy",
  "open-undervalued": "what crypto is most undervalued",
};

export const homeLeadQuestionLabels: Record<string, string> = {
  "open-1000": "$1,000 in crypto", "open-solana": "Solana tokens",
};

export function headlineSignals(signals: readonly HomeSignal[], limit: number): HomeSignal[] {
  const first = signals.filter(signal => signal.kind === "first");
  const rising = signals.filter(signal => signal.kind === "rising");
  const risingSlots = Math.min(rising.length, Math.floor(limit / 2));
  const leading = first.slice(0, limit - risingSlots);
  return [...leading, ...rising.slice(0, limit - leading.length)];
}

export function dailyCardFile(roundId: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(roundId)) throw new Error("Invalid daily card round ID");
  return `daily-card-${roundId}.svg`;
}
