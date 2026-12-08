import { constants, copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { jsonBytes } from "../core/bytes";
import { RunError } from "../core/errors";
import type { HomeData } from "../core/home";
import { privacyMarkerScan } from "../guard";
import { lookupMemo } from "../proof/adapters/solana-read";
import { loadCommittedRound } from "../reader";
import type { FinalizedLookup } from "../reader";
import type { Proof } from "../core/types";
import { ledgerProofFiles } from "../rounds/ledger";
import { jsonFiles, paths, readJson, writeJson } from "../storage";
import { readPublication } from "../storage/publication";
import { collectorGuard, collectorMarkers } from "./panel";

export const releaseMarkerScan = (state: string) => privacyMarkerScan(collectorMarkers(state));

/** Read the ledger and copy the inputs while holding the writer lock. */
export function snapshotRelease(data: string, state: string, input: string, lookup: FinalizedLookup = lookupMemo) {
  const canonical = paths(state, data);
  const snapshot = paths(join(input, "state"), join(input, "data"));
  const publication = readPublication(data);
  const proofIds = publication.roundIds;
  const roundId = publication.roundIds.at(-1);
  if (!roundId) throw new RunError("A completed publication must cover the collector's proof ledger");
  const copy = (source: string, target: string, file: string) => {
    const output = join(target, file);
    mkdirSync(dirname(output), { recursive: true, mode: 0o700 });
    copyFileSync(join(source, file), output, constants.COPYFILE_FICLONE);
  };
  for (const file of Object.keys(publication.files)) copy(join(data, "site"), join(snapshot.data, "site"), file);
  for (const file of jsonFiles(canonical.journals)) copy(canonical.journals, snapshot.journals, basename(file));
  for (const file of jsonFiles(canonical.proofs)) copy(canonical.proofs, snapshot.proofs, basename(file));
  const files = new Map(Object.entries(publication.files).map(([file, hash]) =>
    [file.startsWith("daily-card-") ? "daily-cards/" + file : file, hash] as const));
  for (const id of proofIds) {
    copy(canonical.rounds, snapshot.rounds, id + ".answers.json");
    copy(canonical.markets, snapshot.markets, id + ".market.json");
  }
  return { roundId, origin: publication.origin, data: snapshot.data,
    files: [...files.keys(), ...proofIds.flatMap(id => [`proof-files/proofs/${id}.json`, `proof-files/rounds/${id}.answers.json`])],
    validate() {
      if (ledgerProofFiles(snapshot).map(file => basename(file, ".json")).join(",") !== proofIds.join(",")) {
        throw new RunError("A completed publication must cover the collector's proof ledger");
      }
      if (readJson<HomeData>(join(snapshot.data, "site", "home.json")).round?.roundId !== roundId) {
        throw new RunError("Published home differs from the completed receipt");
      }
    },
    async verify(output: string, hashes: ReadonlyMap<string, { sha256: string }>) {
      for (const [file, hash] of files) {
        if (hashes.get(file)?.sha256 !== hash) throw new RunError("Export differs from its completed publication");
      }
      const guard = collectorGuard(canonical);
      const exported = paths(snapshot.state, join(output, "proof-files"));
      for (const id of proofIds) {
        const name = id + ".json";
        const proof = readFileSync(join(snapshot.proofs, name));
        const digest = Bun.SHA256.hash(proof, "hex");
        if (hashes.get(`proof-files/proofs/${name}`)?.sha256 !== digest) throw new RunError("Exported proof differs from the collector proof");
        const cache = join(state, "release-finality", name);
        let cached: string | undefined;
        try { cached = readJson<string>(cache); } catch { /* Missing evidence requires finality verification. */ }
        // A committed collector journal already records a checked finalized transaction.
        const journal = readJson<{ phase: string; proof?: Proof; signed?: { signature: string } }>(join(snapshot.journals, name));
        const trustedJournal = journal.phase === "committed" && journal.proof && journal.signed?.signature === journal.proof.signature
          && proof.equals(jsonBytes(journal.proof));
        await loadCommittedRound(exported, id, guard, cached === digest || trustedJournal ? undefined : lookup);
        if (cached !== digest) writeJson(cache, digest);
      }
    },
  };
}
