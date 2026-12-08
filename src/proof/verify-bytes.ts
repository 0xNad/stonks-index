import { sha256 } from "../core/bytes";
import { RunError } from "../core/errors";
import type { Cluster, Proof } from "../core/types";
import { memoText, ROUND_ID } from "./index";
import type { Lookup } from "./index";

type TransactionLookup = (cluster: Cluster, signature: string) => Promise<Lookup | { status: "unavailable" }>;

export function parseProof(text: string, roundId: string): Proof {
  if (!ROUND_ID.test(roundId)) throw new RunError("Invalid round ID");
  const proof = JSON.parse(text) as Proof;
  if (!proof || proof.version !== 1 || proof.roundId !== roundId || !["devnet", "mainnet"].includes(proof.cluster)
    || typeof proof.answersSha256 !== "string" || typeof proof.marketSha256 !== "string"
    || typeof proof.signature !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(proof.signature)
    || typeof proof.signer !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(proof.signer)
    || !Number.isSafeInteger(proof.slot) || proof.slot < 1 || !Number.isSafeInteger(proof.blockTime) || proof.blockTime < 1) {
    throw new RunError("Invalid proof receipt");
  }
  memoText(proof);
  return proof;
}

export async function verifyBytes(
  proof: Proof, answers: BufferSource, market?: BufferSource, lookup?: TransactionLookup,
) {
  const [answersSha256, marketSha256] = await Promise.all([sha256(answers), market && sha256(market)]);
  const answersMatch = answersSha256 === proof.answersSha256;
  const marketMatches = marketSha256 === undefined ? null : marketSha256 === proof.marketSha256;
  let rpc: "not-checked" | "matches" | "mismatch" | "pending" | "unavailable" = "not-checked";
  if (lookup) {
    const result = await lookup(proof.cluster, proof.signature);
    if (result.status === "finalized") {
      const item = result.memo;
      rpc = item.signature === proof.signature && item.signer === proof.signer && item.memo === memoText(proof)
        && item.slot === proof.slot && item.blockTime === proof.blockTime ? "matches" : "mismatch";
    } else if (result.status === "unavailable") {
      rpc = "unavailable";
    } else {
      rpc = result.status === "failed" ? "mismatch" : "pending";
    }
  }
  return {
    roundId: proof.roundId, ok: answersMatch && marketMatches === true && (!lookup || rpc === "matches"),
    answersMatch, marketMatches, answersSha256, marketSha256, rpc, cluster: proof.cluster, signature: proof.signature,
  };
}
