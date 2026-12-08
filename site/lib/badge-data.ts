import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BADGE_INDEX_FILE, BADGE_INDEX_SCHEMA, isSafeBadgeId } from "../../src/core/badges";
import type { BadgeIndex } from "../../src/core/badges";
import { siteDataDirectory } from "./build-data";

export { siteOrigin as badgeSiteOrigin } from "./site-origin";

export function readBadgeIndex(dataDirectory = siteDataDirectory()): BadgeIndex | null {
  let text: string;
  try {
    text = readFileSync(join(dataDirectory, "site", BADGE_INDEX_FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const index = JSON.parse(text) as BadgeIndex;
  if (index?.schema !== BADGE_INDEX_SCHEMA || !Array.isArray(index.badges)
    || index.badges.some(entry => typeof entry?.id !== "string" || !isSafeBadgeId(entry.id)
      || typeof entry.message !== "string")) {
    throw new Error("Invalid published badge index");
  }
  return index;
}
