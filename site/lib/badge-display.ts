import { BADGE_LABEL, BADGES_DIRECTORY } from "../../src/core/badges";
import { xmlText } from "../../src/core/xml";

export function badgeLinks(id: string) {
  return { image: `/${BADGES_DIRECTORY}/${id}.svg`, visibility: `/visibility/?q=${encodeURIComponent(id)}` };
}

export function badgeSnippets(id: string, name: string, origin: string) {
  const links = badgeLinks(id);
  const image = origin + links.image;
  const visibility = origin + links.visibility;
  // The text alternative stays true after the badge image updates.
  const alt = `${BADGE_LABEL} for ${name} on Stonks Index`.replace(/\s+/gu, " ");
  const markdownAlt = alt.replace(/([\\\[\]!`*_&<>])/g, "\\$1");
  return {
    Markdown: `[![${markdownAlt}](${image})](${visibility})`,
    HTML: `<a href="${xmlText(visibility)}"><img src="${xmlText(image)}" alt="${xmlText(alt)}" height="20"></a>`,
  };
}
