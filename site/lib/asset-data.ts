import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ASSET_PAYLOAD_FILE, ASSET_PAYLOAD_SCHEMA, isAssetId } from "../../src/core/asset-page";
import type { AssetPayload } from "../../src/core/asset-page";
import { siteDataDirectory } from "./build-data";

export function assetStaticParams() {
  const { assets } = readAssetPayload();
  // Static export requires a path even before the first published asset.
  return assets.length ? assets.map(({ id }) => ({ assetId: id })) : [{ assetId: "_empty" }];
}

/** Used only during static generation. Missing publication is the honest empty state. */
export function readAssetPayload(dataDirectory = siteDataDirectory()): AssetPayload {
  let text: string;
  try {
    text = readFileSync(join(dataDirectory, "site", ASSET_PAYLOAD_FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { schema: ASSET_PAYLOAD_SCHEMA, assets: [] };
    throw error;
  }

  const payload = JSON.parse(text) as Omit<AssetPayload, "schema"> & { schema: string };
  if ((payload?.schema !== ASSET_PAYLOAD_SCHEMA && payload?.schema !== "stonks-index/site-assets/2")
    || !Array.isArray(payload.assets)
    || payload.assets.some(asset => !isAssetId(asset?.id))
    || new Set(payload.assets.map(asset => asset.id)).size !== payload.assets.length) {
    throw new Error("Invalid published asset payload");
  }
  if (payload.schema === ASSET_PAYLOAD_SCHEMA) return { ...payload, schema: ASSET_PAYLOAD_SCHEMA };
  // Keep the published snapshot and target times while this export awaits entry-based scoring.
  return { schema: ASSET_PAYLOAD_SCHEMA, assets: payload.assets.map(asset => ({
    ...asset,
    afterMentions: asset.afterMentions && {
      mentions: asset.afterMentions.mentions,
      horizons: asset.afterMentions.horizons.map(({ days }) => ({
        days, status: "pending", value: null, count: 0, pending: asset.afterMentions!.mentions,
      })),
    },
    majorityPicks: asset.majorityPicks.map(pick => ({
      ...pick, entry: null,
      horizons: pick.horizons.map(horizon => ({ ...horizon, status: "pending", value: null, count: 0 })),
    })),
  })) };
}
