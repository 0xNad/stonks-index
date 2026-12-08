import { answerCoverage, sumAnswerCoverage } from "../core/answer-coverage";
import type { AnswerCoverage, MatchedCoverage } from "../core/answer-coverage";
import type { HomeRate, HomeSignal } from "../core/home";
import type { RoundReadings } from "../readings";
import type { ComparisonDetails } from "../core/round-comparison";
import type { PublishedComparison } from "../readings/comparison";
import { compareMatchedRounds } from "../readings/comparison";
import { measureRound } from "../readings/measures";
import { assetLabel, openPickCounts, orderedReadings } from "./minds";
import type { PublishedAsset } from "./minds";

const DAY_MS = 86_400_000;
const LIMIT = 5;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
type Move = { asset: PublishedAsset; before: HomeRate; after: HomeRate; change: number; smallSample?: boolean; kind: HomeSignal["kind"] };

export interface SnapshotPayload {
  schema: "stonks-index/site-snapshot/1";
  week: { from: string; through: string; rounds: number; coverage: AnswerCoverage; baseline: boolean } | null;
  comparisonDetails?: ComparisonDetails;
  comparison: (MatchedCoverage & { from: string; through: string }) | null;
  newNames: Move[];
  rises: Move[];
  biggestMoves: Move[];
  models: {
    memberId: string; label: string; versions: string[]; coverage: AnswerCoverage;
    topPick: (PublishedAsset & { count: number; of: number }) | null;
  }[];
}

/** Weekly coverage and model picks, with changes from the latest published pair. */
export function publishSnapshot(rounds: readonly RoundReadings[], published?: PublishedComparison): SnapshotPayload {
  const ordered = orderedReadings(rounds);
  const latest = ordered.at(-1);
  const payload: SnapshotPayload = { schema: "stonks-index/site-snapshot/1", week: null, comparison: null,
    newNames: [], rises: [], biggestMoves: [], models: [] };
  if (!latest) return payload;

  const through = latest.identity.roundId;
  const from = new Date(Date.parse(through) - 6 * DAY_MS).toISOString().slice(0, 10);
  const week = ordered.filter(round => round.identity.roundId >= from);
  const assets = new Map<string, PublishedAsset>();
  const models = new Map<string, { label: string; versions: Set<string>; coverage: AnswerCoverage[]; picks: Map<string, number> }>();
  const coverage: AnswerCoverage[] = [];
  const measuredWeek = week.map(round => measureRound(round));
  for (const [index, round] of week.entries()) {
    const measures = measuredWeek[index]!;
    const open = new Set(round.questions.filter(question => question.group === "open").map(question => question.id));
    const questions = measures.questions.filter(question => open.has(question.questionId));
    coverage.push(...questions.map(question => answerCoverage(question.coverage)));
    const counts = openPickCounts(round, measures);
    for (const id of counts.picks.keys()) assets.set(id, assetLabel(round.assets[id]!));
    for (const { id, label, model } of round.panel) {
      const current = counts.members.get(id)!;
      const total = models.get(id) ?? { label, versions: new Set<string>(), coverage: [], picks: new Map<string, number>() };
      total.label = label;
      if (current.answers) total.versions.add(model);
      total.coverage.push(...questions.flatMap(question => question.members.filter(member => member.memberId === id)
        .map(member => answerCoverage(member.coverage))));
      for (const [assetId, count] of current.picks) total.picks.set(assetId, (total.picks.get(assetId) ?? 0) + count);
      models.set(id, total);
    }
  }

  payload.week = { from, through, rounds: week.length, coverage: sumAnswerCoverage(coverage), baseline: latest.identity.sequence === 1 };
  payload.models = [...models].map(([memberId, { label, versions, coverage, picks }]) => {
    const top = [...picks].sort(([a, x], [b, y]) => y - x || compare(a, b))[0];
    const total = sumAnswerCoverage(coverage);
    return { memberId, label, versions: [...versions], coverage: total,
      topPick: top ? { ...assets.get(top[0])!, count: top[1], of: total.analyzed } : null };
  });

  const previous = ordered.at(-2);
  const comparison = compareMatchedRounds(latest, previous, measuredWeek.at(-1), undefined, published, ordered.slice(0, -1));
  if (comparison) payload.comparisonDetails = comparison.details;
  if (!comparison?.open || !previous) return payload;
  const { open } = comparison;
  payload.comparison = { from: comparison.previousRoundId, through, ...open.coverage };
  const moves = open.moves.map(({ assetId, ...move }) => ({
    ...move, asset: assetLabel((latest.assets[assetId] ?? previous.assets[assetId])!),
  }));
  payload.newNames = moves.filter(move => move.kind === "first").slice(0, LIMIT);
  payload.rises = moves.filter(move => move.kind === "rising").slice(0, LIMIT);
  payload.biggestMoves = moves.slice(0, LIMIT);
  return payload;
}
