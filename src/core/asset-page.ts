import type { CloseTarget, SnapshotStart } from "./score-outcome";
import type { ScoreEntry } from "./score-entry";
import type { Question } from "./types";
import type { DatedCoverage } from "./onchain-coverage";

/** Public JSON contract shared by the pure publisher and the static asset routes. */
export const ASSET_PAYLOAD_SCHEMA = "stonks-index/site-assets/3";
export interface AssetPayload {
  schema: typeof ASSET_PAYLOAD_SCHEMA;
  assets: AssetPageData[];
}

export interface AssetPageData {
  id: string;
  name: string;
  symbol: string;
  market: {
    roundId: string;
    fetchedAt: string;
    rank: number | null;
    priceUsd: number | null;
    change7dPct: number | null;
    marketCapUsd: number | null;
    volumeUsd: number | null;
    solanaMint: string | null;
    homeChain: string | null;
    tokenizedStock: boolean;
    onchain?: DatedCoverage | null;
  };
  members: { id: string; label: string }[];
  questions: Pick<Question, "id" | "text" | "group">[];
  history: AssetHistoryRound[];
  quotes: AssetQuote[];
  sources: { domain: string; links: number; answers: number }[];
  afterMentions: { mentions: number; horizons: (AssetReturn & { pending: number })[] } | null;
  majorityPicks: {
    roundId: string;
    memberId: string;
    model: string;
    questionId: string;
    pickCount: number;
    answerCount: number;
    start: SnapshotStart;
    entry: ScoreEntry | null;
    horizons: (AssetReturn & CloseTarget)[];
  }[];
}

export type AssetMarkState = "pick" | "fallback" | "not-named" | "answered" | "held" | "no-answer"
  | "reading-unavailable" | "unread";

export interface AssetHistoryRound {
  tracking?: "entering" | "leaving";
  roundId: string;
  sequence: number;
  questions: {
    id: string;
    members: {
      id: string;
      unread: number;
      marks: { sample: number; state: AssetMarkState; reason?: string }[];
    }[];
  }[];
}

export interface AssetQuote {
  roundId: string;
  slotId: string;
  memberId: string;
  pinnedModel: string;
  reportedModel: string | null;
  answeredAt: string | null;
  questionId: string;
  strength: "pick" | "fallback";
  ambiguous: boolean;
  firstSentence: string;
  quote: string;
  answer: string;
  sources: { url: string; domain: string }[];
}

export interface AssetReturn {
  days: 1 | 3 | 7;
  status: "scored" | "pending" | "unavailable";
  /** Fractional change, e.g. 0.1 means 10%. */
  value: number | null;
  count: number;
}

export const ASSET_PAYLOAD_FILE = "assets.json";

export function isAssetId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9_-]*$/.test(value);
}
