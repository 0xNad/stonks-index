import { RunError } from "../core/errors";
import { HORIZONS } from "./types";
import type { AssetMentions, Figure, Horizon, ModelIdentity, PickScores, RoundScores } from "./types";

const MIN_PICKS = 30;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

type RecordFigure = { count: number; pending: number; unavailable?: number } &
  ({ status: "scored"; value: number } | { status: "too early"; value: null });
type ModelRecord = ModelIdentity & { horizons: { days: Horizon; assetReturn: RecordFigure; excessReturn: RecordFigure }[] };
type PickHorizon = PickScores["horizons"][number];
type AssetSeries = Omit<AssetMentions, "points"> & { points: (AssetMentions["points"][number] & { pending: number })[] };

function ordered(rounds: readonly RoundScores[]): RoundScores[] {
  const sorted = [...rounds].sort((a, b) => compare(a.identity.roundId, b.identity.roundId));
  for (const [index, round] of sorted.entries()) {
    if (round.identity.roundId === sorted[index - 1]?.identity.roundId) {
      throw new RunError("Score history must contain one file per round");
    }
  }
  return sorted;
}

function recordFigure(horizons: PickHorizon[], metric: "assetReturn" | "excessReturn"): RecordFigure {
  const pending = horizons.filter(horizon => horizon[metric]?.status === "pending").length;
  const unavailable = horizons.filter(horizon => horizon[metric]?.status === "unavailable").length;
  const values = horizons.flatMap(horizon => {
    const result = horizon[metric];
    return horizon.matured && result?.status === "scored" ? [result.value] : [];
  });
  const count = values.length;
  const counts = { count, pending, ...(unavailable > 0 && { unavailable }) };
  if (count < MIN_PICKS) return { status: "too early", value: null, ...counts };
  return { status: "scored", value: values.reduce((mean, value) => mean + value / count, 0), ...counts };
}

/** Each member/model version gets its own record. A pick contributes once per horizon to each applicable mean. */
export function modelRecords(rounds: readonly RoundScores[]): ModelRecord[] {
  const groups = new Map<string, { model: ModelIdentity; picks: PickScores[] }>();
  const key = ({ memberId, model }: ModelIdentity) => JSON.stringify([memberId, model]);
  for (const round of ordered(rounds)) {
    for (const model of round.models) {
      const id = key(model);
      if (!groups.has(id)) groups.set(id, { model: { memberId: model.memberId, model: model.model }, picks: [] });
    }
    for (const pick of round.picks) groups.get(key(pick))!.picks.push(pick);
  }
  return [...groups.values()].sort((a, b) => compare(a.model.memberId, b.model.memberId) || compare(a.model.model, b.model.model))
    .map(({ model, picks }) => ({ ...model, horizons: HORIZONS.map(days => {
      const results = picks.flatMap(pick => pick.horizons.filter(horizon => horizon.days === days));
      return { days, assetReturn: recordFigure(results, "assetReturn"), excessReturn: recordFigure(results, "excessReturn") };
    }) }));
}

function meanPoint(points: Figure[]): Figure {
  let count = 0;
  let value = 0;
  for (const point of points) {
    if (point.status !== "scored") continue;
    count += point.count;
    value += (point.value - value) * (point.count / count);
  }
  if (count === 0) {
    const status = points.some(point => point.status === "pending") ? "pending" : "unavailable";
    return { status, value: null, count: 0 };
  }
  return { status: "scored", value, count };
}

/** Average normalized paths across rounds, weighting each contributing mention equally. */
export function afterMentionSeries(rounds: readonly RoundScores[]): AssetSeries[] {
  const groups = new Map<string, AssetMentions[]>();
  for (const round of ordered(rounds)) {
    for (const asset of round.assets) {
      const group = groups.get(asset.assetId) ?? [];
      group.push(asset);
      groups.set(asset.assetId, group);
    }
  }
  return [...groups].sort(([a], [b]) => compare(a, b)).map(([assetId, assets]) => ({
    assetId, mentions: assets.reduce((sum, asset) => sum + asset.mentions, 0),
    points: ([0, ...HORIZONS] as const).map(days => {
      const points = assets.flatMap(({ mentions, points }) =>
        points.filter(point => point.days === days).map(point => ({ point, mentions })));
      const pending = points.reduce((sum, { point, mentions }) => sum + (point.status === "pending" ? mentions : 0), 0);
      return { days, ...meanPoint(points.map(({ point }) => point)), pending };
    }),
  }));
}
