import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { jsonBytes, sha256 } from "../core/bytes";
import type { Cluster, Proof, ProofIdentity } from "../core/types";
import { memoText, ROUND_ID } from "../proof";
import type { Committer, SignedMemo } from "../proof";
import { removeFile, RunError, writeBytes, writeJson } from "../storage";
import type { Paths } from "../storage";

export const JOURNAL_VERSION = 4;

export interface CommitState {
  version: typeof JOURNAL_VERSION;
  cluster: Cluster;
  identity?: ProofIdentity;
  signed?: SignedMemo;
  broadcastAttempts?: number;
  proof?: Proof;
}

function files(paths: Paths, roundId: string) {
  return {
    stagedAnswers: join(paths.staged, roundId + ".answers.json"),
    stagedMarket: join(paths.staged, roundId + ".market.json"),
    answers: join(paths.rounds, roundId + ".answers.json"),
    market: join(paths.markets, roundId + ".market.json"),
    proof: join(paths.proofs, roundId + ".json"),
  };
}

export function withholdUnprovenAnswers(paths: Paths, roundId: string): void {
  const path = files(paths, roundId);
  if (existsSync(path.proof)) return;
  const publicSize = statSync(path.answers, { throwIfNoEntry: false })?.size;
  if (publicSize !== undefined && publicSize === statSync(path.stagedAnswers, { throwIfNoEntry: false })?.size &&
      readFileSync(path.answers).equals(readFileSync(path.stagedAnswers))) {
    // A crash between the public answer and proof writes may leave a copy without a proof.
    removeFile(path.answers);
  }
}

export async function stageCommit(paths: Paths, roundId: string, sequence: number, answers: unknown, market: unknown): Promise<ProofIdentity> {
  if (!ROUND_ID.test(roundId) || !Number.isSafeInteger(sequence) || sequence < 1) throw new RunError("Invalid round identity");
  const path = files(paths, roundId);
  const a = jsonBytes(answers);
  const m = jsonBytes(market);
  writeBytes(path.stagedAnswers, a, true);
  writeBytes(path.stagedMarket, m, true);
  const [answersSha256, marketSha256] = await Promise.all([sha256(a), sha256(m)]);
  return { roundId, sequence, answersSha256, marketSha256 };
}

export async function advanceCommit(
  paths: Paths, state: CommitState, committer: Committer, persist: () => void,
  polling: { count: number; delay: () => Promise<void> },
  validateAnswers?: (answers: Buffer) => void,
): Promise<Proof | null> {
  if (state.version !== JOURNAL_VERSION) throw new RunError("Journal version needs the lead");
  const identity = state.identity;
  if (!identity) throw new RunError("Commit is missing staged hashes");
  const expected = memoText(identity);
  const path = files(paths, identity.roundId);
  const answers = readFileSync(path.stagedAnswers);
  const market = readFileSync(path.stagedMarket);
  const [answersHash, marketHash] = await Promise.all([sha256(answers), sha256(market)]);
  if (answersHash !== identity.answersSha256 || marketHash !== identity.marketSha256) {
    throw new RunError("Staged bytes do not match the journal");
  }

  validateAnswers?.(answers);
  if (!state.signed) {
    state.signed = await committer.sign(state.cluster, expected);
    persist();
  }
  const signed = state.signed;

  async function check(identity: ProofIdentity) {
    const lookup = await committer.lookup(state.cluster, signed.signature);
    if (lookup.status === "finalized") {
      const { signature, signer, memo, slot, blockTime } = lookup.memo;
      if (signature !== signed.signature || signer !== signed.signer || memo !== expected) {
        throw new RunError("Finalized memo does not match the staged round");
      }
      state.proof = { ...identity, version: 1, cluster: state.cluster, signature, signer, slot, blockTime };
      persist();
    }
    return lookup.status;
  }

  if (!state.proof) {
    // A previous broadcast may have landed without acknowledgement. Any resend is identical wire bytes.
    const status = state.broadcastAttempts ? await check(identity) : "absent";
    if (status === "absent") {
      state.broadcastAttempts = (state.broadcastAttempts ?? 0) + 1;
      persist();
      try {
        await committer.broadcast(state.cluster, signed);
      } catch (error) {
        // RPC rejection or a dropped response cannot prove absence. Look up the saved signature next.
        if (!(error instanceof RunError)) throw error;
      }
    }
    for (let poll = 0; poll < polling.count && !state.proof && status !== "failed"; poll++) {
      if (poll) await polling.delay();
      if (await check(identity) === "failed") break;
    }
  }

  if (!state.proof) return null;
  validateAnswers?.(answers);
  writeBytes(path.market, market, true);
  writeBytes(path.answers, answers, true);
  // A proof file is the only downstream readiness marker.
  writeJson(path.proof, state.proof, true);
  return state.proof;
}
