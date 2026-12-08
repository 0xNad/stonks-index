import type { AssetQuote } from "../core/asset-page";
import type { ScoreEntry } from "../core/score-entry";
import type { PanelMember, Question } from "../core/types";
import { HORIZONS, modelRecords } from "../scores";
import type { Figure, PickScores, RoundScores } from "../scores";

type RecordModel = ReturnType<typeof modelRecords>[number] & { label: string; unread: number };
type PanelRound = { readonly panel: readonly PanelMember[]; readonly questions?: readonly Pick<Question, "id" | "text">[];
  askTimes?: ReadonlyMap<string, string>; roundId?: string; unread?: ReadonlyMap<string, number>; scoresUnavailable?: boolean };
type RecordReturn = { priceStatus: "scored"; value: number } |
  { priceStatus: "waiting-for-close" | "waiting-for-entry" | "missing-price"; value: null };
type RecordHorizon = Pick<PickScores["horizons"][number], "days" | "closeAt"> & {
  assetReturn: RecordReturn;
  benchmarkReturn: RecordReturn | null;
  excessReturn: number | null;
};
type RecordPick = Pick<PickScores, "assetId" | "memberId" | "model" | "questionId" | "start"> & {
  roundId: string;
  assetName: string;
  question: string;
  askTimes?: string[];
  entry: ScoreEntry | null;
  // Older version 3 exports contain the pick and its prices without its outcomes.
  benchmark?: PickScores["benchmark"];
  pickCount?: number;
  answerCount?: number;
  horizons?: RecordHorizon[];
};

const modelKey = (memberId: string, model: string) => JSON.stringify([memberId, model]);

function recordReturn({ status, value }: Figure, matured: boolean): RecordReturn {
  if (status === "scored") return { priceStatus: "scored", value };
  if (!matured) return { priceStatus: "waiting-for-close", value };
  return { priceStatus: status === "pending" ? "waiting-for-entry" : "missing-price", value };
}

function recordHorizon({ days, closeAt, matured, assetReturn, benchmarkReturn, excessReturn }:
  PickScores["horizons"][number]): RecordHorizon {
  return { days, closeAt, assetReturn: recordReturn(assetReturn, matured),
    benchmarkReturn: benchmarkReturn && recordReturn(benchmarkReturn, matured),
    excessReturn: excessReturn?.value ?? null };
}

export interface RecordPayload {
  schema: "stonks-index/site-record/3";
  models: RecordModel[];
  unreadByRound: Record<string, number>;
  unscoredByRound?: Record<string, "scoring-pending" | "scoring-unavailable" | "readings-pending">;
  picks: RecordPick[];
}

/** Write to data/site/record.json. Pass one validated score file per round and panels from committed rounds. */
export function publishRecord(scores: readonly RoundScores[], rounds: readonly PanelRound[] = [],
  assets: readonly { id: string; name: string; quotes?: readonly AssetQuote[] }[] = []): RecordPayload {
  const models = new Map<string, RecordModel>();
  const scoredRounds = new Set(scores.map(score => score.identity.roundId));
  const unscoredByRound: NonNullable<RecordPayload["unscoredByRound"]> = {};
  const unreadByRound = new Map<string, number>();
  const unreadByModel = new Map<string, number>();
  const addUnread = (key: string, count: number) => unreadByModel.set(key, (unreadByModel.get(key) ?? 0) + count);
  for (const { panel, roundId, unread, scoresUnavailable } of rounds) {
    if (roundId && !scoredRounds.has(roundId)) {
      unscoredByRound[roundId] = scoresUnavailable ? "scoring-unavailable" : unread ? "scoring-pending" : "readings-pending";
    }
    if (!roundId || !unread) continue;
    unreadByRound.set(roundId, [...unread.values()].reduce((total, count) => total + count, 0));
    for (const { id, model } of panel) addUnread(modelKey(id, model), unread.get(id) ?? 0);
  }
  for (const score of scores) {
    if (unreadByRound.has(score.identity.roundId)) continue;
    unreadByRound.set(score.identity.roundId, score.unread ?? 0);
    for (const { memberId, model, unread } of score.models) addUnread(modelKey(memberId, model), unread ?? 0);
  }
  for (const result of modelRecords(scores)) {
    const key = modelKey(result.memberId, result.model);
    models.set(key, { ...result, label: result.memberId, unread: unreadByModel.get(key) ?? 0 });
  }
  for (const round of rounds) {
    for (const { id, model, label } of round.panel) {
      const key = modelKey(id, model);
      const scored = models.get(key);
      const early = { status: "too early", value: null, count: 0, pending: 0 } as const;
      models.set(key, scored ? { ...scored, label } : { memberId: id, model, label, unread: unreadByModel.get(key) ?? 0,
        horizons: HORIZONS.map(days => ({ days, assetReturn: early, excessReturn: early })) });
    }
  }
  const assetsById = new Map(assets.map(asset => [asset.id, asset]));
  const questionsByRound = new Map(rounds.map(({ roundId, questions }) =>
    [roundId, new Map(questions?.map(({ id, text }) => [id, text]))]));
  const askTimesByRound = new Map(rounds.map(({ roundId, askTimes }) => [roundId, askTimes]));
  const picks = [...scores].sort((a, b) => b.identity.sequence - a.identity.sequence).flatMap(score => {
    const { roundId } = score.identity;
    const entries = new Map(score.entries.map(({ assetId, ...entry }) => [assetId, entry]));
    return score.picks.map(({ assetId, memberId, model, questionId, start, benchmark, pickCount, answerCount, horizons }) => {
      const asset = assetsById.get(assetId);
      const times = askTimesByRound.get(roundId);
      const askTimes = (asset?.quotes ?? []).flatMap(quote => {
        if (quote.roundId !== roundId || quote.memberId !== memberId || quote.questionId !== questionId
          || quote.strength !== "pick") return [];
        const time = times?.get(quote.slotId);
        return time ? [time] : [];
      }).sort();
      return { roundId, assetId, memberId, model, questionId, start, askTimes, benchmark, pickCount, answerCount,
        horizons: horizons.map(recordHorizon),
        assetName: asset?.name ?? assetId,
        question: questionsByRound.get(roundId)?.get(questionId) ?? questionId,
        entry: entries.get(assetId) ?? null };
    });
  });
  return {
    schema: "stonks-index/site-record/3",
    unreadByRound: Object.fromEntries(unreadByRound),
    unscoredByRound,
    models: [...models.values()].sort((a, b) => a.memberId.localeCompare(b.memberId, "en") || a.model.localeCompare(b.model, "en")),
    picks,
  };
}
