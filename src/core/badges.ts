export const BADGES_DIRECTORY = "badges";
export const BADGE_INDEX_FILE = `${BADGES_DIRECTORY}/index.json`;
export const BADGE_INDEX_SCHEMA = "stonks-index/badges/1";
export const BADGE_URL_PATTERN = `/${BADGES_DIRECTORY}/<coingecko-id>.svg`;
export const BADGE_LABEL = "AI visibility";

export type BadgeEntry = { id: string; message: string };
export type BadgeIndex = {
  schema: typeof BADGE_INDEX_SCHEMA;
  roundId: string | null;
  badges: BadgeEntry[];
};

export function isSafeBadgeId(id: string): boolean {
  return id.length <= 251 && /^[a-z0-9]/.test(id) && !/[^a-z0-9_-]/.test(id)
    && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(id);
}
