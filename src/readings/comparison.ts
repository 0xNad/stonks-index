import { answerCoverage, sumAnswerCoverage } from "../core/answer-coverage";
import type { MatchedCoverage } from "../core/answer-coverage";
import type { HomeRate, HomeSignal } from "../core/home";
import { byMatchedModel, smallComparisonSample } from "../core/round-comparison";
import type { ComparisonDetails, RoundDate, TrackingChanges } from "../core/round-comparison";
import { band, jaccard, measureRound } from "./measures";
import type { RoundReadings } from "./index";

type Measures = ReturnType<typeof measureRound>;
type Question = Measures["questions"][number];
type Coverage = Question["coverage"];
type Pick = { assetId: string; count: number };
type Move = { assetId: string; before: HomeRate; after: HomeRate; change: number; smallSample: boolean; kind: HomeSignal["kind"] };
type MatchedMember = { memberId: string; before: Coverage; after: Coverage };
type Cell = MatchedMember & { beforePicks: Pick[]; afterPicks: Pick[] };
type Verdict = NonNullable<Question["verdict"]>;

const mean = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

function picks(question: Question, memberId: string): Pick[] {
  return question.board.flatMap(({ assetId, members }) => {
    const count = members.find(member => member.memberId === memberId)?.pickRate.count;
    return count ? [{ assetId, count }] : [];
  });
}

function comparePicks(cells: Cell[]) {
  if (!cells.length) return null;
  const before = sumAnswerCoverage(cells.map(cell => answerCoverage(cell.before)));
  const after = sumAnswerCoverage(cells.map(cell => answerCoverage(cell.after)));
  const byModel = byMatchedModel(cells);
  const smallSample = smallComparisonSample(cells);
  const coverage: MatchedCoverage = { before, after, models: byModel.size, cells: cells.length };
  const assetIds = new Set(cells.flatMap(cell => [...cell.beforePicks, ...cell.afterPicks].map(pick => pick.assetId)));
  const moves = [...assetIds].flatMap((assetId): Move[] => {
    let beforeCount = 0;
    let afterCount = 0;
    const modelRates = [...byModel.values()].map(group => {
      const cellRates = group.map(cell => {
        const from = cell.beforePicks.find(pick => pick.assetId === assetId)?.count ?? 0;
        const to = cell.afterPicks.find(pick => pick.assetId === assetId)?.count ?? 0;
        beforeCount += from;
        afterCount += to;
        return { before: from / cell.before.analyzed, after: to / cell.after.analyzed };
      });
      return { before: mean(cellRates.map(rate => rate.before)), after: mean(cellRates.map(rate => rate.after)) };
    });
    const beforeShare = mean(modelRates.map(rate => rate.before));
    const afterShare = mean(modelRates.map(rate => rate.after));
    const change = afterShare - beforeShare;
    if (Math.abs(change) < 1e-12) return [];
    const kind = !beforeCount ? "first" : !afterCount ? "dropped" : change > 0 ? "rising" : "falling";
    return [{ assetId, kind, change, smallSample, before: { count: beforeCount, of: before.analyzed, share: beforeShare },
      after: { count: afterCount, of: after.analyzed, share: afterShare } }];
  }).sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || compare(a.assetId, b.assetId));
  return { coverage, moves };
}

function compareVerdicts(before: Verdict, after: Verdict, cells: Cell[]) {
  const prior = new Map(before.byMember.map(member => [member.memberId, member.value]));
  const latest = new Map(after.byMember.map(member => [member.memberId, member.value]));
  const pairs = cells.flatMap(cell => {
    const first = prior.get(cell.memberId);
    const last = latest.get(cell.memberId);
    return first != null && last != null ? [{ cell, first, last }] : [];
  });
  if (!pairs.length) return null;
  return { before: mean(pairs.map(pair => pair.first)), after: mean(pairs.map(pair => pair.last)),
    coverage: { before: pairs.reduce((sum, { cell }) => sum + cell.before.analyzed, 0),
      after: pairs.reduce((sum, { cell }) => sum + cell.after.analyzed, 0),
      smallSample: smallComparisonSample(pairs.map(({ cell }) => cell)) } };
}

/** Keep only the same pinned model and question with analyzed coverage in both rounds. */
export function matchedAnalyzedQuestions(current: RoundReadings, previous: RoundReadings, today: Measures, yesterday: Measures) {
  if (previous.identity.sequence >= current.identity.sequence || previous.identity.roundId >= current.identity.roundId) return [];
  const oldModels = new Map(previous.panel.map(({ id, model }) => [id, model]));
  const oldQuestions = new Map(yesterday.questions.map(question => [question.questionId, question]));
  const definitions = new Map(current.questions.map(question => [question.id, question]));
  const oldDefinitions = new Map(previous.questions.map(question => [question.id, question]));
  return today.questions.flatMap(question => {
    const { questionId } = question;
    const prior = oldQuestions.get(questionId);
    const definition = definitions.get(questionId);
    const oldDefinition = oldDefinitions.get(questionId);
    if (!prior || !definition || !oldDefinition || definition.group !== oldDefinition.group
      || definition.text !== oldDefinition.text) return [];
    const members = current.panel.flatMap(({ id: memberId, model }): MatchedMember[] => {
      if (oldModels.get(memberId) !== model) return [];
      const before = prior.members.find(member => member.memberId === memberId)?.coverage;
      const after = question.members.find(member => member.memberId === memberId)?.coverage;
      return before?.analyzed && after?.analyzed ? [{ memberId, before, after }] : [];
    });
    return members.length ? [{ questionId, question, prior, members }] : [];
  });
}

type Matches = ReturnType<typeof matchedAnalyzedQuestions>;
type Panel = RoundReadings["panel"];
export type PublishedComparison = { previous: RoundDate | null; tracking?: TrackingChanges; panels?: readonly Panel[] };

export function describeComparison(current: RoundReadings | null, previous: RoundReadings | null | undefined,
  prior: RoundDate, matches: Matches, history: readonly RoundReadings[] = [],
  today = current && measureRound(current), yesterday = previous && measureRound(previous),
  tracking: TrackingChanges = { entering: [], leaving: [] }, publishedPanels?: readonly Panel[]): ComparisonDetails {
  const cells = matches.flatMap(({ members }) => members);
  const matched = byMatchedModel(cells);
  const now = new Map(today?.members.map(member => [member.memberId, member.coverage.analyzed]));
  const then = new Map(yesterday?.members.map(member => [member.memberId, member.coverage.analyzed]));
  const openIds = new Set(current?.questions.filter(question => question.group === "open").map(question => question.id));
  const openQuestions = today?.questions.filter(({ questionId }) => openIds.has(questionId)) ?? [];
  const previousPanel = publishedPanels?.[0] ?? previous?.panel ?? [];
  const earlierPanels = publishedPanels ?? [previous, ...history].flatMap(round => round ? [round.panel] : []);
  const currentIds = new Set(current?.panel.map(({ id }) => id));
  const models: ComparisonDetails["models"] = [];
  for (const { id, label, model } of current?.panel ?? []) {
    const group = matched.get(id);
    if (group) {
      models.push({ id, label, status: "matched", before: group.reduce((sum, cell) => sum + cell.before.analyzed, 0),
        after: group.reduce((sum, cell) => sum + cell.after.analyzed, 0) });
      continue;
    }
    const before = previous ? then.get(id) ?? 0 : null;
    const after = now.get(id) ?? 0;
    const firstRound = (previous != null || publishedPanels != null)
      && !earlierPanels.some(panel => panel.some(member => member.id === id && member.model === model));
    if (!firstRound) {
      models.push({ id, label, status: after ? "unmatched" : "no-analyzed", before, after });
      continue;
    }
    if (!after) {
      const calls = current!.slots.filter(slot => slot.member === id);
      const allCallsUnavailable = calls.length > 0 && calls.every(({ terminal }) => terminal !== "answer" && terminal !== "held");
      models.push({ id, label, status: "new", before: 0, after: 0, picks: [], noAnalyzedAnswers: true,
        ...(allCallsUnavailable && { allCallsUnavailable: true }) });
      continue;
    }
    const totals = new Map<string, number>();
    for (const question of openQuestions) {
      for (const { assetId, count } of picks(question, id)) totals.set(assetId, (totals.get(assetId) ?? 0) + count);
    }
    const openAnswers = openQuestions.reduce((sum, question) =>
      sum + (question.members.find(member => member.memberId === id)?.coverage.analyzed ?? 0), 0);
    models.push({ id, label, status: "new", before: 0, after: openAnswers,
      picks: [...totals].sort(([a, x], [b, y]) => y - x || compare(a, b)).map(([assetId, count]) => {
        const { id, name, symbol } = current!.assets[assetId]!;
        return { id, name, symbol, count };
      }) });
  }
  for (const { id, label } of current ? previousPanel : []) {
    if (!currentIds.has(id)) models.push({ id, label, status: "missing", before: previous ? then.get(id) ?? 0 : null, after: 0 });
  }
  return { previous: { roundId: prior.roundId, sequence: prior.sequence }, models, smallSample: smallComparisonSample(cells), tracking };
}

/** Compare against the immediately preceding published round, even across a UTC day gap. */
export function compareMatchedRounds(current: RoundReadings, previous?: RoundReadings,
  today = measureRound(current), yesterday = previous && measureRound(previous), published?: PublishedComparison,
  history: readonly RoundReadings[] = []) {
  const priorRound = published ? published.previous : previous?.identity;
  if (!priorRound || priorRound.sequence >= current.identity.sequence || priorRound.roundId >= current.identity.roundId) return null;
  const { roundId: previousRoundId } = priorRound;
  if (previous?.identity.roundId !== previousRoundId || previous.identity.sequence !== priorRound.sequence) {
    previous = undefined;
    yesterday = undefined;
  }
  const matches = previous && yesterday ? matchedAnalyzedQuestions(current, previous, today, yesterday) : [];
  const details = describeComparison(current, previous, priorRound, matches, history, today, yesterday, published?.tracking, published?.panels);
  const trackedChanges = new Set([...details.tracking.entering, ...details.tracking.leaving].map(({ id }) => id));
  const matchedPicks = (question: Question, memberId: string) => picks(question, memberId)
    .filter(({ assetId }) => !trackedChanges.has(assetId));
  const oldModels = new Map(previous?.panel.map(member => [member.id, member.model]));
  const modelChanges = current.panel.flatMap(({ id, model }) => {
    const before = oldModels.get(id);
    return before && before !== model ? [{ kind: "model" as const, memberId: id, before, after: model }] : [];
  });
  const open = new Set(current.questions.filter(question => question.group === "open").map(question => question.id));
  const matchedOpen: Cell[] = [];
  const byQuestion = new Map<string, NonNullable<ReturnType<typeof comparePicks>>>();
  const verdictScores = [];
  const verdictCoverage = { before: 0, after: 0, smallSample: false };
  const verdictChanges = [];
  const majorityChanges = [];
  const overlap = new Map<string, { before: number; after: number; value: number; smallSample: boolean }[]>();
  for (const { questionId, question, prior, members } of matches) {
    const cells = members.map(({ memberId, before, after }) => ({
      memberId, before, after, beforePicks: matchedPicks(prior, memberId), afterPicks: matchedPicks(question, memberId),
    }));
    if (open.has(questionId)) {
      const result = comparePicks(cells);
      if (result) byQuestion.set(questionId, result);
      matchedOpen.push(...cells);
    }
    for (const { memberId, before, after, beforePicks, afterPicks } of cells) {
      const first = new Set(beforePicks.filter(pick => pick.count * 2 > before.analyzed).map(pick => pick.assetId));
      const last = new Set(afterPicks.filter(pick => pick.count * 2 > after.analyzed).map(pick => pick.assetId));
      const added = [...last].filter(id => !first.has(id)).sort(compare);
      const dropped = [...first].filter(id => !last.has(id)).sort(compare);
      const smallSample = smallComparisonSample([{ memberId, before, after }]);
      const memberOverlap = overlap.get(memberId) ?? [];
      memberOverlap.push({ before: before.analyzed, after: after.analyzed, value: jaccard(first, last), smallSample });
      overlap.set(memberId, memberOverlap);
      if (added.length || dropped.length) majorityChanges.push({ kind: "majority" as const, questionId, memberId, added, dropped, before: before.analyzed, after: after.analyzed,
        smallSample });
    }
    if (!prior.verdict || !question.verdict) continue;
    const scores = compareVerdicts(prior.verdict, question.verdict, cells);
    if (!scores) continue;
    verdictScores.push(scores.after - scores.before);
    verdictCoverage.before += scores.coverage.before;
    verdictCoverage.after += scores.coverage.after;
    verdictCoverage.smallSample ||= scores.coverage.smallSample;
    const before = band(scores.before)!;
    const after = band(scores.after)!;
    if (before !== after) verdictChanges.push({ kind: "verdict" as const, questionId, before, after, samples: scores.coverage });
  }
  return {
    previousRoundId, details,
    open: comparePicks(matchedOpen),
    byQuestion, overlap,
    indexChange: verdictScores.length ? mean(verdictScores) : null,
    indexSamples: verdictScores.length ? verdictCoverage : null,
    changes: [...modelChanges, ...verdictChanges, ...majorityChanges],
  };
}
