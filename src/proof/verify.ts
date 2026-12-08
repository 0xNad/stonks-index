import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RunError } from "../core/errors";
import type { Cluster, Proof } from "../core/types";
import { ROUND_ID } from "./index";
import type { Lookup } from "./index";
import { parseProof, verifyBytes } from "./verify-bytes";

type TransactionLookup = (cluster: Cluster, signature: string) => Promise<Lookup>;

export function proofFile(proofsDirectory: string, roundId: string): Proof {
  if (!ROUND_ID.test(roundId)) throw new RunError("Invalid round ID");
  return parseProof(readFileSync(join(proofsDirectory, roundId + ".json"), "utf8"), roundId);
}

export async function verifyRound(paths: { rounds: string; proofs: string; markets: string }, roundId: string, lookup?: TransactionLookup) {
  const proof = proofFile(paths.proofs, roundId);
  return verifyBytes(
    proof,
    readFileSync(join(paths.rounds, roundId + ".answers.json")),
    readFileSync(join(paths.markets, roundId + ".market.json")),
    lookup,
  );
}
