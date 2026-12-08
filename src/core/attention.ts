import { byMatchedModel, smallComparisonSample, trackingChanges } from "./round-comparison";
import type { ComparisonDetails, MatchCell } from "./round-comparison";
import type { VisibilityAsset, VisibilityRound } from "./visibility";

export const ATTENTION_MIN_POINTS = 2;
const limit = 10;

export const attentionLabels = {
  newlyNamed: "Newly named",
  newlyPicked: "Newly picked",
  rising: "Rising",
  falling: "Falling",
  dropped: "Dropped",
} as const;

type AttentionClass = keyof typeof attentionLabels;
type Counts = { named: number; picked: number };
type Rates = Counts & { namedShare: number; pickedShare: number };
type RoundSummary = Pick<VisibilityRound, "roundId" | "analyzedAnswers"> & { matchedAnswers: number };


export type AttentionMover = Pick<VisibilityAsset, "id" | "name" | "symbol" | "rank"> & {
  smallSample: boolean;
  before: Rates;
  after: Rates;
};

export type Attention = {
  before: RoundSummary | null;
  after: RoundSummary | null;
  reason: string | null;
  comparison?: ComparisonDetails;
  movers: Record<AttentionClass, AttentionMover[]>;
};

const zero: Counts = { named: 0, picked: 0 };

function summary(round: VisibilityRound | undefined, matchedAnswers = 0): RoundSummary | null {
  return round ? { roundId: round.roundId, analyzedAnswers: round.analyzedAnswers, matchedAnswers } : null;
}

type MatchedQuestion = { questionId: string; members: readonly MatchCell[] };
type WeightedCell = MatchCell & { questionId: string; weight: number };

function rates(asset: VisibilityAsset, cells: readonly WeightedCell[], side: "before" | "after"): Rates {
  const counts = new Map(asset.questions.map(({ questionId, models }) =>
    [questionId, new Map(models.map(model => [model.memberId, model]))]));
  const result = { named: 0, picked: 0, namedShare: 0, pickedShare: 0 };
  for (const { questionId, memberId, weight, [side]: { analyzed } } of cells) {
    const { named, picked } = counts.get(questionId)?.get(memberId) ?? zero;
    result.named += named;
    result.picked += picked;
    result.namedShare += named / analyzed * weight;
    result.pickedShare += picked / analyzed * weight;
  }
  return result;
}

/** Project the latest published pair using the board's matched model and question cells. */
export function measureAttention(current?: VisibilityRound, previous?: VisibilityRound,
  questions: readonly MatchedQuestion[] = [], details?: ComparisonDetails): Attention {
  const movers: Attention["movers"] = { newlyNamed: [], newlyPicked: [], rising: [], falling: [], dropped: [] };
  const unavailable = (reason: string): Attention => ({
    before: summary(previous), after: summary(current), reason, movers, ...(comparison && { comparison }),
  });
  const grouped = byMatchedModel(questions.flatMap(({ questionId, members }) => members.map(cell => ({ ...cell, questionId }))));
  const cells: WeightedCell[] = [...grouped.values()].flatMap(group =>
    group.map(cell => ({ ...cell, weight: 1 / (grouped.size * group.length) })));
  const total = (side: "before" | "after", group: readonly MatchCell[] = cells) =>
    group.reduce((sum, cell) => sum + cell[side].analyzed, 0);
  const comparison: ComparisonDetails | undefined = current && previous ? {
    previous: { roundId: previous.roundId, sequence: previous.sequence },
    tracking: trackingChanges(previous.assets, current.assets),
    smallSample: smallComparisonSample(cells),
    models: [...grouped].map(([id, group]) => ({ id, label: current.models.find(model => model.id === id)?.label ?? id,
      status: "matched", before: total("before", group), after: total("after", group) })),
    ...details,
  } : undefined;
  if (!current || !previous || !comparison) return unavailable("No movers yet. Two rounds are needed for a comparison.");
  if (!current.readingReady || !previous.readingReady) {
    return unavailable("No movers yet. Readings are needed for both rounds.");
  }
  if (!cells.length) {
    return unavailable("No movers yet. There are no matching open questions with analyzed answers from the same pinned model in both rounds.");
  }

  const beforeById = new Map(previous.assets.map(asset => [asset.id, asset]));
  const candidates: Record<AttentionClass, { mover: AttentionMover; magnitude: number }[]> = {
    newlyNamed: [], newlyPicked: [], rising: [], falling: [], dropped: [],
  };
  for (const asset of current.assets) {
    const { id, name, symbol, rank } = asset;
    const prior = beforeById.get(id);
    if (!prior) continue;
    const first = rates(prior, cells, "before");
    const last = rates(asset, cells, "after");
    const named = last.namedShare - first.namedShare;
    const picked = last.pickedShare - first.pickedShare;
    const mover = { id, name, symbol, rank, before: first, after: last, smallSample: comparison.smallSample };
    const add = (kind: AttentionClass, magnitude: number) => candidates[kind].push({ mover, magnitude });
    if (!first.named && last.named) add("newlyNamed", named);
    if (!first.picked && last.picked) add("newlyPicked", picked);
    if (first.named && !last.named) add("dropped", -named);
    if (!first.named || !last.named) continue;

    // Allow for rounding error at the percentage-point threshold.
    const rising = Math.max(named, first.picked ? picked : 0);
    const falling = Math.max(-named, -picked);
    if (rising + 1e-12 >= ATTENTION_MIN_POINTS / 100) add("rising", rising);
    if (falling + 1e-12 >= ATTENTION_MIN_POINTS / 100) add("falling", falling);
  }
  for (const kind of Object.keys(attentionLabels) as AttentionClass[]) {
    movers[kind] = candidates[kind].sort((a, b) => (Math.abs(b.magnitude - a.magnitude) < 1e-12 ? 0 : b.magnitude - a.magnitude) || a.mover.id.localeCompare(b.mover.id, "en"))
      .slice(0, limit).map(({ mover }) => mover);
  }
  return { before: summary(previous, total("before")), after: summary(current, total("after")), reason: null, movers, comparison };
}
