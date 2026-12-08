import { ASSET_PAYLOAD_FILE, ASSET_PAYLOAD_SCHEMA, isAssetId } from "../core/asset-page";
import type { AssetHistoryRound, AssetMarkState, AssetPageData, AssetPayload, AssetQuote } from "../core/asset-page";
import { RunError } from "../core/errors";
import { memberName } from "../core/home";
import { datedCoverage } from "../core/onchain-coverage";
import type { CoverageFile } from "../core/onchain-coverage";
import { trackedAssets } from "../core/visibility";
import { SCORE_SCHEMA } from "../core/score-outcome";
import type { Asset, ProofIdentity } from "../core/types";
import type { CommittedRound, CommittedSlot } from "../reader";
import type { ResolvedName, RoundReadings } from "../readings";
import { isHouseAsset, snapshotAssets, trackingInputs } from "../readings/registry";
import { afterMentionSeries } from "../scores/summaries";
import type { RoundScores } from "../scores/types";

export { ASSET_PAYLOAD_FILE };

export interface AssetPublishRound {
  /** Supply loaded, privacy-checked rounds with finalized proofs. */
  committed: CommittedRound;
  readings: RoundReadings | null;
  scores: RoundScores | null;
  coverage?: CoverageFile | null;
}

type RecordedSlot = CommittedSlot & {
  gapReason?: string;
};

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

function sameRound(a: ProofIdentity, b: ProofIdentity): boolean {
  return a.roundId === b.roundId && a.sequence === b.sequence
    && a.answersSha256 === b.answersSha256 && a.marketSha256 === b.marketSha256;
}

function sourceLinks(citations: readonly string[]): AssetQuote["sources"] {
  const links = new Map<string, string>();
  for (const citation of citations) {
    const url = URL.parse(citation);
    if (url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password) {
      links.set(url.href, url.hostname.replace(/^www\./, ""));
    }
  }
  return [...links].map(([url, domain]) => ({ url, domain }));
}

function countSources(quotes: readonly AssetQuote[]): AssetPageData["sources"] {
  const domains = new Map<string, { domain: string; links: number; answers: number }>();
  for (const quote of quotes) {
    const seen = new Set<string>();
    for (const { domain } of quote.sources) {
      const row = domains.get(domain) ?? { domain, links: 0, answers: 0 };
      row.links++;
      if (!seen.has(domain)) row.answers++;
      domains.set(domain, row);
      seen.add(domain);
    }
  }
  return [...domains.values()].sort((a, b) => b.links - a.links || compare(a.domain, b.domain));
}

const gapLabels = new Map([
  ["plan-limit", "Plan limit reached"],
  ["signed-out", "Signed out"],
  ["plan-ceiling", "Plan allowance reached"],
  ["tool-unverified", "Tool not verified"],
  ["tool-changed-preflight-failed", "Tool changed and its isolation check failed"],
  ["canary-failed", "Clean-start check failed"],
  ["canary-control-missing", "Clean-start control missing"],
  ["window-skipped", "Round window closed"],
  ["uncertain", "Call outcome uncertain"],
  ["error", "Call failed"],
  ["member-unavailable", "Model unavailable"],
]);

function context({ committed: round, readings, coverage }: AssetPublishRound) {
  const members = new Map(round.panel.map(member => [member.id, member]));
  const house = new Set(readings?.houseQuestionIds);
  const questions = round.questions.filter(question => question.group !== "house" && !house.has(question.id));
  const allowedQuestions = new Set(questions.map(question => question.id));
  const market = snapshotAssets(round.market);
  const readingsBySlot = new Map(readings?.slots.map(slot => [slot.id, slot]));
  const slots = new Map<string, { slot: RecordedSlot; names: Map<string, ResolvedName>; read: boolean; unread: boolean }[]>();
  const quotes = new Map<string, AssetQuote[]>();
  for (const slot of round.slots as readonly RecordedSlot[]) {
    if (!allowedQuestions.has(slot.question)) continue;
    const saved = readingsBySlot.get(slot.id);
    const reading = saved?.reading;
    const names = new Map<string, ResolvedName>();
    const read = !!reading && reading.type !== "error";
    if (slot.terminal === "answer" && reading && read) {
      for (const name of reading.names) {
        const id = name.resolution?.assetId;
        if (!isAssetId(id) || name.house || !slot.answer.text.includes(name.quote)) continue;
        const asset = market.get(id);
        if (!asset || isHouseAsset(asset)) continue;
        const prior = names.get(id);
        if (!prior || (prior.strength === "fallback" && name.strength === "pick")) names.set(id, name);
      }
      if (names.size) {
        const { answer } = slot;
        const answeredAt = slot.attempts?.findLast(attempt => attempt.status === "answer")?.endedAt ?? null;
        const firstSentence = reading.firstSentence;
        if (!firstSentence || !answer.text.trimStart().startsWith(firstSentence)) {
          throw new RunError("Asset reading opening differs from the committed answer");
        }
        const sources = sourceLinks(answer.citations);
        for (const [assetId, name] of names) {
          const list = quotes.get(assetId) ?? [];
          list.push({
            roundId: round.proof.roundId, slotId: slot.id, memberId: slot.member, questionId: slot.question,
            pinnedModel: members.get(slot.member)!.model, reportedModel: answer.reportedModel,
            answeredAt, firstSentence, quote: name.quote, answer: answer.text, sources,
            strength: name.strength, ambiguous: name.resolution?.match === "ambiguous",
          });
          quotes.set(assetId, list);
        }
      }
    }
    const group = slots.get(slot.question) ?? [];
    group.push({ slot, read, names, unread: !!saved?.unread });
    slots.set(slot.question, group);
  }
  const track = trackedAssets(trackingInputs(round.market));
  return { round, market, questions, slots, quotes, coverage, tracked: new Set(track.map(({ id }) => id)) };
}

function historyFor(assetId: string, round: ReturnType<typeof context>, questions: ReadonlySet<string>): AssetHistoryRound {
  const { roundId, sequence } = round.round.proof;
  return { roundId, sequence, questions: round.questions.filter(question => questions.has(question.id)).map(({ id, group }) => {
    const members = new Map(round.round.panel.map(({ id }) => [id, { id, unread: 0,
      marks: [] as AssetHistoryRound["questions"][number]["members"][number]["marks"] }]));
    for (const { slot, names, read, unread } of round.slots.get(id) ?? []) {
      const readState = group === "open" ? names.get(assetId)?.strength ?? "not-named" : "answered";
      const state: AssetMarkState = slot.terminal === "answer"
        ? (unread ? "unread" : read ? readState : "reading-unavailable")
        : (slot.terminal === "held" ? "held" : "no-answer");
      const reason = state === "no-answer" ? gapLabels.get(slot.gapReason ?? "") ?? gapLabels.get(slot.terminal) : undefined;
      const member = members.get(slot.member)!;
      if (state === "unread") member.unread++;
      member.marks.push({ sample: slot.sample, state, ...(reason ? { reason } : {}) });
    }
    for (const { marks } of members.values()) marks.sort((a, b) => a.sample - b.sample);
    return { id, members: [...members.values()] };
  }) };
}

function marketFor(asset: Asset, { round: { proof }, coverage }: ReturnType<typeof context>): AssetPageData["market"] {
  const { fetchedAt, rank, priceUsd, change7dPct, marketCapUsd, volumeUsd } = asset;
  const onchain = datedCoverage(coverage, asset.id);
  return {
    roundId: proof.roundId, fetchedAt, rank, priceUsd, change7dPct, marketCapUsd, volumeUsd,
    homeChain: onchain?.homeChain ?? asset.homeChain, solanaMint: onchain ? onchain.mint.value : asset.solanaMint,
    tokenizedStock: asset.categories?.some(category => /\btokenized[ -](?:stocks?|equities)\b/i.test(category)) ?? false,
    onchain,
  };
}

/** Return the payload for data/site/assets.json. No I/O, clock, or adapter calls. */
export function publishAssets(input: readonly AssetPublishRound[]): AssetPayload {
  const ordered = [...input].sort((a, b) => compare(b.committed.proof.roundId, a.committed.proof.roundId));
  const roundIds = new Set<string>();
  for (const { committed: { proof }, readings, scores } of ordered) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(proof.roundId) || !Number.isSafeInteger(proof.sequence)
      || proof.sequence < 1 || roundIds.has(proof.roundId)) {
      throw new RunError("Asset publishing requires distinct prospective rounds");
    }
    if ((readings && !sameRound(readings.identity, proof))
      || (scores && (!readings || scores.schema !== SCORE_SCHEMA || !sameRound(scores.identity, proof)
        || scores.readerVersion !== readings.version || scores.modelFileSha256 !== readings.modelFileSha256))) {
      throw new RunError("Asset readings or scores refer to different inputs");
    }
    roundIds.add(proof.roundId);
  }
  const rounds = ordered.map(context);
  const ids = [...new Set(rounds.flatMap(round => [...round.quotes.keys()]))].sort(compare);
  const scoreFiles = ordered.flatMap(({ scores }) => scores ? [scores] : []);
  const entriesByRound = new Map(scoreFiles.map(score => [score.identity.roundId,
    new Map(score.entries.map(({ assetId, ...entry }) => [assetId, entry]))]));
  const seriesById = new Map(afterMentionSeries(scoreFiles).map(series => [series.assetId, series]));

  return { schema: ASSET_PAYLOAD_SCHEMA, assets: ids.map(id => {
    const quotes = rounds.flatMap(({ quotes }) => [...(quotes.get(id) ?? [])]
      .sort((a, b) => compare(b.answeredAt ?? "", a.answeredAt ?? "") || compare(a.slotId, b.slotId)));
    const questions = new Set(quotes.map(quote => quote.questionId));
    const questionLabels = new Map<string, AssetPageData["questions"][number]>();
    const memberLabels = new Map<string, { id: string; label: string }>();
    for (const { questions: asked, round } of rounds) {
      for (const { id, text, group } of asked) {
        if (questions.has(id) && !questionLabels.has(id)) questionLabels.set(id, { id, text, group });
      }
      for (const { id, label } of round.panel) {
        if (!memberLabels.has(id)) memberLabels.set(id, { id, label: memberName({ id, label }) });
      }
    }
    const latest = rounds.find(({ market }) => {
      const asset = market.get(id);
      return asset && !isHouseAsset(asset);
    })!;
    const asset = latest.market.get(id)!;
    const series = seriesById.get(id);
    return {
      id, name: asset.name, symbol: asset.symbol, market: marketFor(asset, latest),
      questions: [...questionLabels.values()], members: [...memberLabels.values()],
      history: rounds.map((round, index) => {
        const previous = rounds[index + 1];
        const tracked = round.tracked.has(id);
        const tracking = previous && previous.tracked.has(id) !== tracked ? (tracked ? "entering" : "leaving") : undefined;
        return { ...historyFor(id, round, questions), ...(tracking && { tracking }) };
      }), quotes, sources: countSources(quotes),
      afterMentions: series ? { mentions: series.mentions, horizons: series.points.flatMap(({ days, value, status, count, pending }) =>
        days === 0 ? [] : [{ days, value: value === null ? null : value / 100 - 1, status, count, pending }]) } : null,
      majorityPicks: scoreFiles.flatMap(scores => scores.picks.filter(pick => pick.assetId === id && questions.has(pick.questionId))
        .map(({ memberId, model, questionId, pickCount, answerCount, start, horizons }) => ({
          roundId: scores.identity.roundId, memberId, model, questionId, pickCount, answerCount, start,
          entry: entriesByRound.get(scores.identity.roundId)?.get(id) ?? null,
          horizons: horizons.map(({ days, closeAt, matured, assetReturn }) => ({ days, closeAt, matured, ...assetReturn })),
        }))),
    };
  }) };
}
