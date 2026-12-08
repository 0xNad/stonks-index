export type Cluster = "devnet" | "mainnet";
export type Repeats = 2 | 3;
export type QuestionGroup = "open" | "verdict" | "framing" | "house";

export interface Question {
  id: string;
  text: string;
  group: QuestionGroup;
  benchmark?: "BTC" | "SOL";
}

export interface PanelMember {
  id: string;
  label: string;
  model: string;
  /** Model id sent to the tool's switch when it differs from the served, pinned name. */
  request?: string;
  route: string;
}

export interface Slot {
  id: string;
  member: string;
  question: string;
  sample: number;
}

export interface Usage {
  inputTokens: number | null;
  outputTokens: number | null;
  searches: number | null;
}

export interface Answer {
  text: string;
  model: string;
  reportedModel: string | null;
  provider: string;
  usage: Usage;
  citations: string[];
  searchUsed: boolean | null;
  finishReason: string | null;
  flags: Array<"model-not-reported" | "no-search" | "search-unknown" | "no-links" | "cut-off" | "refused">;
}

export interface Asset {
  id: string;
  name: string;
  symbol: string;
  rank: number | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  volumeUsd: number | null;
  change7dPct: number | null;
  categories: string[] | null;
  homeChain: string | null;
  solanaMint: string | null;
  fetchedAt: string;
}

export interface MarketUniverse {
  source: "CoinGecko";
  capturedFrom: string;
  capturedTo: string;
  global: Asset[];
  solana: Asset[];
  trending: Array<{ id: string; name: string; symbol: string }>;
  basket: Asset[];
  missing: string[];
}

export interface ProofIdentity {
  roundId: string;
  sequence: number;
  answersSha256: string;
  marketSha256: string;
}

export interface Proof extends ProofIdentity {
  version: 1;
  cluster: Cluster;
  signature: string;
  signer: string;
  slot: number;
  blockTime: number;
}
