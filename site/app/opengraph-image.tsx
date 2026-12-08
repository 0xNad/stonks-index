import type { HomeData } from "../../src/core/home";
import manifest from "../.generated/home.json";
import { homeShare } from "../lib/share-content";
import { shareImage } from "../lib/share-image";
import { readVisibilityPayload } from "../lib/visibility-data";

export const dynamic = "force-static";

export default function Image() {
  return shareImage(homeShare(manifest as HomeData, readVisibilityPayload().attention));
}
