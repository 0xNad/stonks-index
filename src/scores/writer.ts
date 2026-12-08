import { mkdir, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { jsonBytes } from "../core/bytes";
import { RunError } from "../core/errors";
import type { RoundScores } from "./types";

/** Replace a derived score file as more horizons mature. Use the same data root as the collector. */
export async function writeRoundScores(dataDirectory: string, scores: RoundScores): Promise<string> {
  const { roundId } = scores.identity;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(roundId)) throw new RunError("Invalid score round ID");
  const directory = join(dataDirectory, "scores");
  const path = join(directory, `${roundId}.json`);
  const bytes = jsonBytes(scores);
  await mkdir(directory, { recursive: true });
  const temporary = join(directory, `.${crypto.randomUUID()}.tmp`);
  const file = await open(temporary, "wx");
  try {
    try { await file.writeFile(bytes); } finally { await file.close(); }
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
  return path;
}
