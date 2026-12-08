import type { Proof } from "../../src/core/types";

export function proofFiles(roundId: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(roundId)) throw new Error("Invalid public round ID");
  return {
    proof: `proofs/${roundId}.json`,
    answers: `rounds/${roundId}.answers.json`,
  };
}

export const proofFilesUrl = "/proof-files/";

export function explorerUrl(proof: Proof) {
  const cluster = proof.cluster === "devnet" ? "?cluster=devnet" : "";
  return `https://explorer.solana.com/tx/${proof.signature}${cluster}`;
}
