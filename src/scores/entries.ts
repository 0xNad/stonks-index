import { RunError } from "../core/errors";
import type { ScoreEntry } from "../core/score-entry";
import type { ProofIdentity } from "../core/types";
import type { PricePoint } from "../market";
import type { RoundScores } from "./types";

export const ENTRY_WINDOW_MS = 6 * 60 * 60_000;

const isEntryPrice = (price: number) => Number.isFinite(price) && price > 0;

export function savedEntries(previous: RoundScores | null, identity: ProofIdentity, committedAt: number,
  allowed: (id: string) => boolean): Map<string, ScoreEntry> {
  const entries = new Map<string, ScoreEntry>();
  if (!previous) return entries;
  const prior = previous.identity;
  if (prior?.roundId !== identity.roundId || prior.sequence !== identity.sequence
    || prior.answersSha256 !== identity.answersSha256 || prior.marketSha256 !== identity.marketSha256
    || previous.committedAt !== new Date(committedAt).toISOString() || !Array.isArray(previous.entries)) {
    throw new RunError("Saved score entries must match the committed round");
  }
  for (const entry of previous.entries) {
    const time = Date.parse(entry?.at);
    if (!entry || !Number.isFinite(time) || time < committedAt || time > committedAt + ENTRY_WINDOW_MS
      || new Date(time).toISOString() !== entry.at || !isEntryPrice(entry.priceUsd)
      || !allowed(entry.assetId) || entries.has(entry.assetId)) {
      throw new RunError("Invalid saved score entry");
    }
    entries.set(entry.assetId, { at: entry.at, priceUsd: entry.priceUsd });
  }
  return entries;
}

export function firstEntry(points: readonly PricePoint[], from: number, to: number): ScoreEntry | null {
  let earliest = Infinity;
  let price: number | null = null;
  for (const { timestamp, priceUsd } of points) {
    if (!Number.isSafeInteger(timestamp) || timestamp < from || timestamp > to || !isEntryPrice(priceUsd)) continue;
    if (timestamp < earliest) {
      earliest = timestamp;
      price = priceUsd;
    } else if (timestamp === earliest && price !== priceUsd) {
      price = null;
    }
  }
  return price === null ? null : { at: new Date(earliest).toISOString(), priceUsd: price };
}
