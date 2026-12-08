const DAY_MS = 86_400_000;

export type RoundDate = { roundId: string; sequence: number };
export type TrackedCoin = { id: string; name: string; symbol: string };
export type TrackingChanges = { entering: TrackedCoin[]; leaving: TrackedCoin[] };
export type ModelComparison = {
  id: string;
  label: string;
  status: "matched" | "new" | "missing" | "unmatched" | "no-analyzed";
  before: number | null;
  after: number | null;
  noAnalyzedAnswers?: true;
  allCallsUnavailable?: true;
  picks?: (TrackedCoin & { count: number })[];
};
export type ComparisonDetails = {
  previous: RoundDate;
  models: ModelComparison[];
  smallSample: boolean;
  tracking: TrackingChanges;
};
export type MatchCell = { memberId: string; before: { analyzed: number }; after: { analyzed: number } };

export function byMatchedModel<T extends MatchCell>(cells: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const cell of cells) {
    const group = groups.get(cell.memberId) ?? [];
    group.push(cell);
    groups.set(cell.memberId, group);
  }
  return groups;
}

export function smallComparisonSample(cells: readonly MatchCell[]): boolean {
  return cells.some(({ before, after }) => before.analyzed <= 3 || after.analyzed <= 3);
}

export function trackingChanges(prior: readonly TrackedCoin[], current: readonly TrackedCoin[]): TrackingChanges {
  const difference = (from: readonly TrackedCoin[], against: readonly TrackedCoin[]) => {
    const ids = new Set(against.map(({ id }) => id));
    return from.filter(({ id }) => !ids.has(id)).map(({ id, name, symbol }) => ({ id, name, symbol }));
  };
  return { entering: difference(current, prior), leaving: difference(prior, current) };
}

const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dateLabel = (time: number) => shortDate.format(time);

export function comparisonGap(current: string, previous: string): string {
  const first = Date.parse(previous) + DAY_MS;
  const last = Date.parse(current) - DAY_MS;
  if (first > last) return "";
  return first === last ? `No round on ${dateLabel(first)}.`
    : `No rounds from ${dateLabel(first)} to ${dateLabel(last)}.`;
}

const list = new Intl.ListFormat("en-GB", { type: "conjunction" });
export function comparisonText(current: RoundDate, previous: RoundDate, models: readonly ModelComparison[] = []): string {
  const matched = models.filter(({ status }) => status === "matched").map(({ label }) => label);
  const title = `Round ${current.sequence} vs round ${previous.sequence} (${dateLabel(Date.parse(previous.roundId))})`;
  return [`${title}${matched.length ? `, ${list.format(matched)}` : ""}.`,
    comparisonGap(current.roundId, previous.roundId),
    ...models.filter(({ status }) => status === "new").map(({ label }) => `${label}'s first round is shown separately.`),
    ...models.filter(({ status }) => status === "no-analyzed").map(({ label }) => `${label} has no analyzed answers this round.`),
    ...models.filter(({ status }) => status === "missing").map(({ label }) => `${label} is missing from this round.`),
  ].filter(Boolean).join(" ");
}
