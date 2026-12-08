import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RunError } from "../core/errors";
import { readJson, writeJson } from "./index";

export type Publication = { origin: string; roundIds: string[]; files: Record<string, string> };
const receipt = ".publication.json";
const hash = (file: string) => Bun.SHA256.hash(readFileSync(file), "hex");
const validFile = /^(?:badges\/)?[a-z0-9][a-z0-9._-]*\.(?:json|xml|csv|svg)$/;

export function writePublication(directory: string, roundIds: string[], files: string[], origin: string): void {
  writeJson(join(directory, receipt), {
    origin, roundIds, files: Object.fromEntries(files.map(file => [file, hash(join(directory, file))])),
  });
}

export function readPublication(data: string): Publication {
  const directory = join(data, "site");
  const value = readJson<Publication>(join(directory, receipt));
  if (typeof value?.origin !== "string" || !Array.isArray(value.roundIds) || value.roundIds.some((id, i, ids) =>
    !/^\d{4}-\d{2}-\d{2}$/.test(id) || (i > 0 && id <= ids[i - 1]!))
    || !value.files || !["home.json", "feed.json", "feed.xml", "record.json"].every(file => Object.hasOwn(value.files, file))) {
    throw new RunError("A completed publication is required");
  }
  for (const [file, expected] of Object.entries(value.files)) {
    if (!validFile.test(file) || typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected)) {
      throw new RunError("Invalid publication receipt");
    }
  }
  return value;
}
