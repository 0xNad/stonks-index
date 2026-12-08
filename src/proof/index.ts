import type { Cluster, ProofIdentity } from "../core/types";

export interface SignedMemo {
  signature: string;
  signer: string;
  wire: string;
}

export interface LandedMemo {
  signature: string;
  signer: string;
  memo: string;
  slot: number;
  blockTime: number;
}

export type Lookup = { status: "finalized"; memo: LandedMemo } | { status: "absent" | "pending" | "failed" };

export interface Committer {
  chooseCluster(): Promise<Cluster>;
  sign(cluster: Cluster, memo: string): Promise<SignedMemo>;
  broadcast(cluster: Cluster, transaction: SignedMemo): Promise<void>;
  lookup(cluster: Cluster, signature: string): Promise<Lookup>;
}

export const ROUND_ID = /^(?:rehearsal-)?\d{4}-\d{2}-\d{2}$/;
const HEX_256 = /^[\da-f]{64}$/;

export function memoText(proof: ProofIdentity): string {
  const { roundId, sequence, answersSha256, marketSha256 } = proof;
  if (!ROUND_ID.test(roundId) || !Number.isSafeInteger(sequence) || sequence < 1
    || !HEX_256.test(answersSha256) || !HEX_256.test(marketSha256)) throw new Error("Invalid proof identity");
  return `stonks-index/1 round=${roundId} seq=${sequence} answers=${answersSha256} market=${marketSha256}`;
}
