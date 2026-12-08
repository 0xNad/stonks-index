import { visibilityShare } from "../../lib/share-content";
import { shareImage } from "../../lib/share-image";
import { readVisibilityPayload } from "../../lib/visibility-data";

export const dynamic = "force-static";

export default function Image() {
  const { rounds } = readVisibilityPayload();
  return shareImage(visibilityShare(rounds[0]));
}
