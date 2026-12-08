export const SCORE_SCHEMA = "stonks-index/scores/3";

export interface SnapshotStart {
  priceUsd: number | null;
  snapshotAt: string;
}

export interface CloseTarget {
  closeAt: string;
  matured: boolean;
}
