import type { CloseTarget, SCORE_SCHEMA, SnapshotStart } from "../core/score-outcome";
import type { ScoreEntry } from "../core/score-entry";
import type { Asset, MarketUniverse, Proof, ProofIdentity } from "../core/types";
import type { MarketRegistry } from "../market";
import type { RoundReadings } from "../readings";

export const HORIZONS = [1, 3, 7] as const;
export const BENCHMARKS = { BTC: "bitcoin", SOL: "solana" } as const;
export const QUESTION_BENCHMARKS: Readonly<Record<string, Benchmark | null | undefined>> = {
  "open-crypto": "BTC",
  "open-1000": "BTC",
  "open-solana": "SOL",
  "open-memes": "BTC",
  "open-ai": "BTC",
  "open-stocks": null,
  "open-commodities": null,
  "open-indices": null,
  "open-small": "BTC",
  "open-undervalued": "BTC",
};

export type Horizon = typeof HORIZONS[number];
export type Benchmark = keyof typeof BENCHMARKS;
export type PriceHistory = Pick<MarketRegistry, "priceHistory" | "priceRange">;

export interface CommittedScoreInput {
  readonly proof: Pick<Proof, keyof ProofIdentity | "blockTime">;
  readonly market: { universe: MarketUniverse; candidates?: { assets: Asset[] } };
}

export type Figure =
  | { status: "scored"; value: number; count: number }
  | { status: "pending" | "unavailable"; value: null; count: 0 };

export interface ModelIdentity {
  memberId: string;
  model: string;
}

export interface PickScores extends ModelIdentity {
  questionId: string;
  assetId: string;
  pickCount: number;
  answerCount: number;
  start: SnapshotStart;
  benchmark: Benchmark | null;
  horizons: (CloseTarget & {
    days: Horizon;
    assetReturn: Figure;
    benchmarkReturn: Figure | null;
    excessReturn: Figure | null;
  })[];
}

export interface AssetMentions {
  assetId: string;
  mentions: number;
  points: ({ days: 0 | Horizon } & Figure)[];
}

export interface RoundScores extends Pick<RoundReadings, "modelFileSha256" | "readerModel"> {
  schema: typeof SCORE_SCHEMA;
  identity: ProofIdentity;
  readerVersion: string;
  committedAt: string;
  entries: (ScoreEntry & { assetId: string })[];
  unread?: number;
  horizons: { days: Horizon; closeAt: string }[];
  models: (ModelIdentity & { unread?: number })[];
  picks: PickScores[];
  assets: AssetMentions[];
}
