import { comparisonGap } from "./round-comparison";
import { coverageText } from "./answer-coverage";
import { headlineSignals } from "./home";
import type { HomeData } from "./home";
import { xmlText as xml } from "./xml";

const ink = "#101418";
const secondary = "#4b5563";
const rule = "#e3e6ea";
const displayFont = '"Barlow Condensed", "Arial Narrow", Arial, sans-serif';
const numberFont = 'Charter, "Bitstream Charter", "Sitka Text", Cambria, Georgia, serif';

export function dailyCard(home: HomeData): string | null {
  const { round, board } = home;
  if (!round || !board) return null;
  const { index } = board;
  const verdict = index.band ?? "No stance recorded";
  const stampInk = index.band === "stonks" || index.band === "ultra stonks" ? "#15803d"
    : index.band === "stonks?" ? "#b45309" : index.band === "not stonks" ? "#b91c1c" : ink;
  const stampWidth = verdict.length * 17 + 24;
  const declines = board.signals.filter(signal => signal.kind === "dropped" || signal.kind === "falling");
  const leading = [...headlineSignals(board.signals, declines.length ? 2 : 3), ...declines].slice(0, 3);
  const labels = { first: "New", rising: "Rising", dropped: "Dropped", falling: "Falling" };
  const signals = leading.map(({ asset, current, prior, kind, change, smallSample }, row) => {
    const tag = Array.from(asset.symbol.toUpperCase()).slice(0, 18).join("");
    const points = `${change > 0 ? "+" : "−"}${Math.abs(change * 100).toFixed(1)} pp`;
    return `<text x="64" y="${450 + row * 35}" font-size="22">${xml(tag)} · ${labels[kind]} · ${prior.count} of ${prior.of} → ${current.count} of ${current.of} analyzed answers · ${points}${smallSample ? " · Small sample" : ""}</text>`;
  }).join("\n");
  const count = `${index.answers} verdict answers with a stance · ${index.activeMembers} of ${board.members.length} models · model-weighted`;
  const verdictCalls = coverageText(index.coverage);
  const comparison = board.openComparison;
  const previous = board.previousRoundId;
  const date = previous ? ` vs ${previous}` : "";
  const gap = previous && comparisonGap(round.roundId, previous);
  const changeSummary = round.sequence === 1 ? "First round · baseline for future comparisons."
    : comparison ? `Matched open answers${date} · model-weighted${gap ? ` · ${gap}` : ""}`
      : `No matched open answers${date}.${gap ? ` ${gap}` : ""}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-labelledby="title description">
<title id="title">Stonks Index · ${xml(round.roundId)}</title>
<desc id="description">Round ${round.sequence}. ${xml(verdict)}. ${count}. Verdict calls: ${verdictCalls}. ${changeSummary}</desc>
<rect width="1200" height="630" fill="#ffffff"/>
<rect x="32.5" y="32.5" width="1135" height="565" rx="12" fill="none" stroke="${rule}" stroke-width="1"/>
<rect x="48" y="56" width="1104" height="254" fill="#f6f7f9"/>
<path d="M64 110.5h1072M64 318.5h1072M64 542.5h1072" stroke="${rule}" stroke-width="1"/>
<g fill="${ink}" font-family="Open Sans, sans-serif" style="font-variant-numeric: tabular-nums">
<text x="64" y="96" font-family='${displayFont}' font-size="32" font-weight="800">STONKS INDEX</text>
<text x="1136" y="96" text-anchor="end" font-size="20" fill="${secondary}">${xml(round.roundId)} UTC · round ${round.sequence} · Solana ${xml(round.cluster)}</text>
<text x="64" y="234" font-family='${numberFont}' font-size="96" font-weight="700">${index.value === null ? "—" : index.value.toFixed(1)}</text>
<g transform="translate(64 252) rotate(-2 ${stampWidth / 2} 22)" fill="${stampInk}">
<rect x="0.5" y="0.5" width="${stampWidth - 1}" height="43" rx="5" fill="none" stroke="${stampInk}" stroke-width="1"/>
<rect x="3.5" y="3.5" width="${stampWidth - 7}" height="37" rx="2" fill="none" stroke="${stampInk}" stroke-width="1"/>
<text x="${stampWidth / 2}" y="31" text-anchor="middle" font-family='${displayFont}' font-size="24" font-weight="800">${xml(verdict.toUpperCase())}</text>
</g>
<text x="1136" y="264" text-anchor="end" font-size="20" fill="${secondary}">${count}</text>
<text x="1136" y="292" text-anchor="end" font-size="20" fill="${secondary}">Verdict calls · ${verdictCalls}</text>
<text x="64" y="355" font-size="20" fill="${secondary}">${changeSummary}</text>
${comparison ? `<text x="64" y="383" font-size="18" fill="${secondary}">Today · ${coverageText(comparison.after)}</text>
<text x="64" y="408" font-size="18" fill="${secondary}">Previous · ${coverageText(comparison.before)}</text>
${signals || '<text x="64" y="450" font-size="22">Pick shares held steady.</text>'}` : ""}
<text x="64" y="567" font-size="16" fill="${secondary}">AI-generated answers · Data by CoinGecko</text>
<text x="1136" y="567" text-anchor="end" font-size="16" fill="${secondary}">This is what the machines say. It is not advice.</text>
</g>
</svg>\n`;
}
