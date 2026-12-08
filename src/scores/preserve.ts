import type { Figure, PickScores, RoundScores } from "./types";

function keepScored<T extends Figure | null>(current: T, previous?: T): T {
  return current && current.status !== "scored" && previous?.status === "scored" && Number.isFinite(previous.value)
    ? { ...current, status: "scored", value: previous.value, count: previous.count } : current;
}

const pickKey = (pick: PickScores) =>
  JSON.stringify([pick.memberId, pick.model, pick.questionId, pick.assetId, pick.benchmark]);

/** Entry prices are already pinned. Keep previously observed closes when no replacement price arrives. */
export function preserveScoredCloses(scores: RoundScores, previous: RoundScores | null): RoundScores {
  if (!previous) return scores;
  const priorPicks = new Map(previous.picks.map(pick => [pickKey(pick), pick]));
  const priorAssets = new Map(previous.assets.map(asset => [asset.assetId, asset]));
  const sameClose = (days: number, closeAt: string | undefined) =>
    days === 0 || (closeAt && previous.horizons.some(target => target.days === days && target.closeAt === closeAt));
  return { ...scores,
    picks: scores.picks.map(pick => {
      const prior = priorPicks.get(pickKey(pick));
      if (!prior) return pick;
      return { ...pick, horizons: pick.horizons.map(target => {
        const closed = prior.horizons.find(horizon => horizon.days === target.days && horizon.closeAt === target.closeAt);
        if (!closed) return target;
        const assetReturn = keepScored(target.assetReturn, closed.assetReturn);
        const benchmarkReturn = keepScored(target.benchmarkReturn, closed.benchmarkReturn);
        if (assetReturn === target.assetReturn && benchmarkReturn === target.benchmarkReturn) return target;
        const excess = assetReturn.status === "scored" && benchmarkReturn?.status === "scored"
          ? assetReturn.value - benchmarkReturn.value : NaN;
        const excessReturn = Number.isFinite(excess) ? { status: "scored" as const, count: 1, value: excess } : target.excessReturn;
        return { ...target, matured: true, assetReturn, benchmarkReturn, excessReturn };
      }) };
    }),
    assets: scores.assets.map(asset => {
      const prior = priorAssets.get(asset.assetId);
      if (!prior) return asset;
      return { ...asset, points: asset.points.map(point => {
        const priorPoint = prior.points.find(candidate => candidate.days === point.days);
        const closeAt = scores.horizons.find(target => target.days === point.days)?.closeAt;
        const kept = sameClose(point.days, closeAt) ? keepScored(point, priorPoint) : point;
        return kept.status === "scored" ? { ...kept, count: asset.mentions } : kept;
      }) };
    }),
  };
}
