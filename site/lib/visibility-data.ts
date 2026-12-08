import { readFileSync } from "node:fs";
import { join } from "node:path";
import { measureAttention } from "../../src/core/attention";
import { VISIBILITY_FILE, VISIBILITY_SCHEMA } from "../../src/core/visibility";
import type { VisibilityPayload } from "../../src/core/visibility";
import { siteDataDirectory } from "./build-data";

/** Reads the published projection during static generation. */
export function readVisibilityPayload(dataDirectory = siteDataDirectory()): VisibilityPayload {
  let text: string;
  try {
    text = readFileSync(join(dataDirectory, "site", VISIBILITY_FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { schema: VISIBILITY_SCHEMA, rounds: [], attention: measureAttention() };
    }
    throw error;
  }
  const payload = JSON.parse(text) as VisibilityPayload;
  if (payload?.schema !== VISIBILITY_SCHEMA || !Array.isArray(payload.rounds) || !payload.attention?.movers) {
    throw new Error("Invalid published visibility payload");
  }
  return payload;
}
