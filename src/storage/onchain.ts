import { join } from "node:path";
import { isAssetId } from "../core/asset-page";
import { isAssetCoverage, isCoverageRequests, ONCHAIN_SCHEMA } from "../core/onchain-coverage";
import type { CoverageFile } from "../core/onchain-coverage";
import type { Proof } from "../core/types";
import { readJson } from "./index";

export const coveragePath = (data: string, roundId: string) => join(data, "onchain", `${roundId}.json`);

/** Optional market data must never block publication. */
export function readCoverage(data: string, proof: Proof): CoverageFile | null {
  try {
    const snapshot = readJson<CoverageFile>(coveragePath(data, proof.roundId));
    if (snapshot?.schema !== ONCHAIN_SCHEMA || snapshot.roundId !== proof.roundId
      || snapshot.marketSha256 !== proof.marketSha256 || typeof snapshot.capturedAt !== "string"
      || !Number.isFinite(Date.parse(snapshot.capturedAt)) || Date.parse(snapshot.capturedAt) < proof.blockTime * 1_000
      || new Date(snapshot.capturedAt).toISOString() !== snapshot.capturedAt
      || !isCoverageRequests(snapshot.requests) || !snapshot.assets || typeof snapshot.assets !== "object" || Array.isArray(snapshot.assets)
      || (snapshot.readingsSha256 != null && !/^[a-f0-9]{64}$/.test(snapshot.readingsSha256))
      || (snapshot.candidateIds !== undefined && (!Array.isArray(snapshot.candidateIds)
        || !snapshot.candidateIds.every((id, i, ids) => isAssetId(id) && (i === 0 || ids[i - 1]! < id))))
      || !Object.entries(snapshot.assets).every(([id, value]) => isAssetId(id) && isAssetCoverage(value))) return null;
    return snapshot;
  } catch {
    return null;
  }
}
