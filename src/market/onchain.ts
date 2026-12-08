import type { CoverageRequests, OnchainMetrics } from "../core/onchain-coverage";

export interface MintCapture {
  metrics: OnchainMetrics;
  requests: CoverageRequests;
}

export interface OnchainSource {
  forMint(mint: string, signal: AbortSignal): Promise<MintCapture>;
}
