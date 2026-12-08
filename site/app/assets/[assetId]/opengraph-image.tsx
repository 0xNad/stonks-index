import type { HomeData } from "../../../../src/core/home";
import manifest from "../../../.generated/home.json";
import { assetStaticParams, readAssetPayload } from "../../../lib/asset-data";
import { readBadgeIndex } from "../../../lib/badge-data";
import { assetShare } from "../../../lib/share-content";
import { shareImage } from "../../../lib/share-image";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return assetStaticParams();
}

export default async function Image({ params }: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await params;
  const asset = readAssetPayload().assets.find(entry => entry.id === assetId);
  // Next exports 404 response bodies as files. The empty-build path has no card.
  if (!asset) return new Response(null, { status: 410 });
  const badge = readBadgeIndex()?.badges.find(({ id }) => id === assetId);
  const { round, board } = manifest as HomeData;
  return shareImage(assetShare(asset, badge, board ? null : round));
}
