import { editorialImage } from "../../lib/share-image";

export const dynamic = "force-static";

export default function Image() {
  return editorialImage("/snapshot/");
}
