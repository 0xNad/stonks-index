import { BADGE_INDEX_SCHEMA, BADGE_LABEL, isSafeBadgeId } from "../core/badges";
import type { BadgeEntry, BadgeIndex } from "../core/badges";
import { RunError } from "../core/errors";
import type { VisibilityAsset, VisibilityRound } from "../core/visibility";
import { xmlText } from "../core/xml";

// Glyph advances in pixels at 11px. All decimal digits have the same advance.
const glyphWidths: Record<string, number> = {
  " ": 3, A: 8, I: 3,
  a: 6, b: 6, c: 6, d: 6, e: 6, f: 3, g: 6, i: 3, k: 6, l: 3,
  m: 9, n: 6, o: 6, p: 6, r: 4, s: 6, t: 3, v: 6, y: 6,
  "0": 6, "1": 6, "2": 6, "3": 6, "4": 6, "5": 6, "6": 6, "7": 6, "8": 6, "9": 6,
};
const padding = 6;
const ink = "#101418";
const white = "#ffffff";
// Slate rather than ink, so the label half keeps its shape on dark pages such as GitHub in dark mode.
const labelFill = "#4b5563";
const outlined = { fill: white, text: labelFill, outline: true };
const badgeColors = {
  picked: { fill: "#ff8c00", text: ink, outline: false },
  named: { fill: "#e3e6ea", text: ink, outline: false },
  absent: outlined,
  pending: { fill: "#e3e6ea", text: labelFill, outline: false },
  notTracked: outlined,
};
type BadgeState = keyof typeof badgeColors;

function textWidth(text: string): number {
  return Array.from(text).reduce((sum, character) => sum + glyphWidths[character]!, 0);
}

function badgeSvg(id: string, name: string, roundId: string, message: string, state: BadgeState): string {
  const labelText = textWidth(BADGE_LABEL);
  const messageText = textWidth(message);
  const left = labelText + 2 * padding;
  const right = messageText + 2 * padding;
  const width = left + right;
  const { fill, text, outline } = badgeColors[state];
  const titleId = `stonks-badge-title-${id}`;
  // Keep the 1px outline inside the right segment, including at the seam.
  const border = outline ? `
<path d="M${left + .5} .5H${width - 4}a3.5 3.5 0 0 1 3.5 3.5v12a3.5 3.5 0 0 1-3.5 3.5H${left + .5}Z" fill="none" stroke="#c9ced6" stroke-width="1"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" viewBox="0 0 ${width} 20" role="img" aria-labelledby="${titleId}">
<title id="${titleId}">${xmlText(`Stonks Index · ${roundId} UTC · ${name} · ${BADGE_LABEL}: ${message}`)}</title>
<path d="M4 0H${left}V20H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4Z" fill="${labelFill}"/>
<path d="M${left} 0H${width - 4}a4 4 0 0 1 4 4v12a4 4 0 0 1-4 4H${left}Z" fill="${fill}"/>${border}
<g font-family="Arial, sans-serif" font-size="11" style="font-variant-numeric: tabular-nums">
<text x="${padding}" y="14" fill="${white}" textLength="${labelText}" lengthAdjust="spacingAndGlyphs">${BADGE_LABEL}</text>
<text x="${left + padding}" y="14" fill="${text}" textLength="${messageText}" lengthAdjust="spacingAndGlyphs">${message}</text>
</g>
</svg>
`;
}

function visibilityStatus(asset: VisibilityAsset, analyzed: ReadonlySet<string>, pending: boolean): {
  state: BadgeState;
  message: string;
} {
  if (pending) return { state: "pending", message: "pending" };
  const active = asset.models.filter(model => analyzed.has(model.memberId));
  const picked = active.filter(model => model.picked > 0).length;
  const named = active.filter(model => model.named > 0).length;
  if (picked) return { state: "picked", message: `picked by ${picked} of ${analyzed.size} models` };
  if (named) return { state: "named", message: `named by ${named} of ${analyzed.size} models` };
  return { state: "absent", message: "not named" };
}

/** Use the full newest-first visibility history to keep previously issued badge URLs. */
export function publishBadges(rounds: readonly VisibilityRound[]): {
  index: BadgeIndex;
  images: (BadgeEntry & { name: string; svg: string })[];
} {
  const [latest] = rounds;
  if (!latest) return { index: { schema: BADGE_INDEX_SCHEMA, roundId: null, badges: [] }, images: [] };
  const analyzed = new Set(latest.models.filter(model => model.openAnswers > 0).map(model => model.id));
  const pending = !latest.readingReady || latest.openAnswers === 0;
  const assets = new Map<string, { asset: VisibilityAsset; tracked: boolean }>();
  for (const round of rounds) {
    for (const asset of round.assets) {
      if (!assets.has(asset.id)) assets.set(asset.id, { asset, tracked: round === latest });
    }
  }
  const images = [...assets.values()].map(({ asset, tracked }) => {
    const { id, name } = asset;
    if (!isSafeBadgeId(id)) throw new RunError("Unsafe visibility asset ID for a badge filename");
    const { state, message } = tracked ? visibilityStatus(asset, analyzed, pending)
      : { state: "notTracked" as const, message: "not tracked" };
    return { id, name, message, svg: badgeSvg(id, name, latest.roundId, message, state) };
  });
  return {
    index: { schema: BADGE_INDEX_SCHEMA, roundId: latest.roundId,
      badges: images.map(({ id, message }) => ({ id, message })) },
    images,
  };
}
