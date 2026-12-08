import { basename } from "node:path";
import { RunError } from "../core/errors";
import type { Proof, ProofIdentity } from "../core/types";
import { jsonFiles, readJson } from "../storage";
import type { Paths } from "../storage";
import { JOURNAL_VERSION } from "./commit";

type LedgerEntry = {
  id: string;
  version: number;
  sequence: number;
  phase: "collecting" | "committing" | "committed" | "gap";
  proof?: Proof;
  identity?: ProofIdentity;
};

export function readRoundLedger<T extends LedgerEntry>(paths: Paths) {
  const journals = new Map<string, T>();
  const problems = new Map<string, string>();
  for (const path of jsonFiles(paths.journals)) {
    const roundId = basename(path, ".json");
    let journal: T | null = null;
    try { journal = readJson<T>(path); } catch { /* Fail closed for an unreadable journal. */ }
    if (journal?.version !== JOURNAL_VERSION || journal.id !== roundId) {
      problems.set(roundId, "needs-lead-journal-version");
    } else {
      journals.set(roundId, journal);
    }
  }
  const proofFiles = jsonFiles(paths.proofs);
  if (problems.size) return { journals, proofFiles, problems };
  const claims = new Map<number, string>();
  const proofDates = new Set<string>();
  const invalid = (id: string) => problems.set(id, "needs-lead-public-sequence");
  for (const path of proofFiles) {
    const roundId = basename(path, ".json");
    proofDates.add(roundId);
    let proof: Proof | null = null;
    try { proof = readJson<Proof>(path); } catch { /* Fail closed for an unreadable proof. */ }
    const journal = journals.get(roundId);
    if (!proof || !journal?.proof || (journal.phase !== "committing" && journal.phase !== "committed")
      || proof.roundId !== roundId || proof.sequence !== journal.sequence || claims.has(proof.sequence)
      || proof.signature !== journal.proof.signature || proof.answersSha256 !== journal.proof.answersSha256
      || proof.marketSha256 !== journal.proof.marketSha256) invalid(roundId);
    if (proof) claims.set(proof.sequence, roundId);
  }
  for (const journal of journals.values()) {
    if (journal.phase === "gap") continue;
    const owner = claims.get(journal.sequence);
    if ((owner !== undefined && owner !== journal.id)
      || (journal.phase === "committed" && !proofDates.has(journal.id))
      || !Number.isSafeInteger(journal.sequence) || journal.sequence < 1
      || (journal.identity && (journal.identity.sequence !== journal.sequence || journal.identity.roundId !== journal.id))) {
      invalid(journal.id);
    }
    claims.set(journal.sequence, journal.id);
  }
  return { journals, proofFiles, problems };
}

export function ledgerProofFiles(paths: Paths): string[] {
  const { proofFiles, problems } = readRoundLedger(paths);
  const first = problems.entries().next().value;
  if (first) throw new RunError(`Round ledger needs the lead (${first[0]}, ${first[1]})`);
  return proofFiles;
}
