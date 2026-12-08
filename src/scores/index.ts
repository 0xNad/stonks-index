import { RunError } from "../core/errors";
import { SCORE_SCHEMA } from "../core/score-outcome";
import { measureRound, unreadByMember } from "../readings";
import type { RoundReadings } from "../readings";
import { isHouseAsset, snapshotAssets } from "../readings/registry";
import { ENTRY_WINDOW_MS, firstEntry, savedEntries } from "./entries";
import { preserveScoredCloses } from "./preserve";
import { BENCHMARKS, HORIZONS, QUESTION_BENCHMARKS } from "./types";
import type { AssetMentions, Benchmark, CommittedScoreInput, Figure, Horizon, PickScores, PriceHistory, RoundScores } from "./types";

export { afterMentionSeries, modelRecords } from "./summaries";
export { writeRoundScores } from "./writer";
export { BENCHMARKS, HORIZONS, QUESTION_BENCHMARKS } from "./types";
export type * from "./types";

const DAY_MS = 86_400_000;
const finite = (value: number | null): number | null => Number.isFinite(value) ? value : null;
const date = (timestamp: number) => new Date(timestamp).toISOString();
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

interface Target {
  days: Horizon;
  closeTime: number;
  historyDate: string;
  matured: boolean;
}

function closeTarget(committedAt: number, asOf: number, days: Horizon): Target {
  const closeTime = Math.ceil(committedAt / DAY_MS) * DAY_MS + days * DAY_MS;
  return { days, closeTime, historyDate: date(closeTime - DAY_MS).slice(0, 10), matured: asOf >= closeTime };
}

function figure(value: number | null, count = 1, matured = true): Figure {
  if (!matured) return { status: "pending", value: null, count: 0 };
  if (value === null) return { status: "unavailable", value: null, count: 0 };
  return { status: "scored", value, count };
}

type MajorityPick = Omit<PickScores, "start" | "horizons">;

/** Previous scores pin market entries for this round. asOf is UTC milliseconds. */
export async function scoreRound(readings: RoundReadings, round: CommittedScoreInput, history: PriceHistory,
  asOf: number, signal: AbortSignal, previous: RoundScores | null): Promise<RoundScores> {
  const { identity } = readings;
  const { proof } = round;
  if (proof.roundId !== identity.roundId || proof.sequence !== identity.sequence
    || proof.answersSha256 !== identity.answersSha256 || proof.marketSha256 !== identity.marketSha256) {
    throw new RunError("Score inputs refer to different committed rounds");
  }
  const committedAt = proof.blockTime * 1_000;
  if (!Number.isSafeInteger(proof.blockTime) || proof.blockTime < 1 || !Number.isFinite(asOf)
    || !Number.isFinite(new Date(committedAt + 8 * DAY_MS).getTime())) {
    throw new RunError("Invalid scoring times");
  }
  signal.throwIfAborted();

  const snapshot = snapshotAssets(round.market);
  const allowed = (id: string) => {
    const asset = snapshot.get(id);
    return asset !== undefined && !isHouseAsset(asset);
  };
  const houseQuestions = new Set(readings.houseQuestionIds);
  const openQuestions = new Map<string, Benchmark | null>();
  for (const { id, group } of readings.questions) {
    if (group !== "open" || houseQuestions.has(id)) continue;
    const benchmark = QUESTION_BENCHMARKS[id];
    if (!Object.hasOwn(QUESTION_BENCHMARKS, id) || benchmark === undefined) {
      throw new RunError("Open question has no scoring benchmark rule: " + id);
    }
    openQuestions.set(id, benchmark);
  }
  const models = readings.panel.map(({ id, model }) => ({ memberId: id, model }))
    .sort((a, b) => compare(a.memberId, b.memberId));
  const unread = unreadByMember(readings.slots);
  const modelByMember = new Map(models.map(model => [model.memberId, model]));
  const majority: MajorityPick[] = [];
  for (const { questionId, board } of measureRound(readings).questions) {
    const benchmark = openQuestions.get(questionId);
    if (benchmark === undefined) continue;
    for (const { assetId, members } of board) {
      if (!allowed(assetId)) continue;
      for (const { memberId, majority: picked, pickRate } of members) {
        if (picked) majority.push({ ...modelByMember.get(memberId)!, assetId, questionId, benchmark,
          pickCount: pickRate.count, answerCount: pickRate.of });
      }
    }
  }
  majority.sort((a, b) => compare(a.memberId, b.memberId) || compare(a.questionId, b.questionId) || compare(a.assetId, b.assetId));

  const mentions = new Map<string, number>();
  for (const slot of readings.slots) {
    if (slot.terminal !== "answer" || !slot.reading || slot.reading.type === "error" || !openQuestions.has(slot.question)) continue;
    const ids = new Set(slot.reading.names.flatMap(({ house, strength, resolution }) =>
      !house && strength === "pick" && resolution && allowed(resolution.assetId) ? [resolution.assetId] : []));
    for (const id of ids) mentions.set(id, (mentions.get(id) ?? 0) + 1);
  }

  const targets = HORIZONS.map(days => closeTarget(committedAt, asOf, days));
  const matured = targets.filter(target => target.matured);
  const start = (id: string): number | null => {
    const price = snapshot.get(id)?.priceUsd;
    return allowed(id) && price != null && Number.isFinite(price) && price > 0 ? price : null;
  };
  const ids = [...new Set([...mentions.keys(), ...majority.flatMap(({ assetId, benchmark }) =>
    benchmark === null ? [assetId] : [assetId, BENCHMARKS[benchmark]])])].sort(compare);
  const benchmarks = new Set<string>(Object.values(BENCHMARKS));
  const entries = savedEntries(previous, identity, committedAt, id => allowed(id) || benchmarks.has(id));
  const entryEnd = Math.min(committedAt + ENTRY_WINDOW_MS, Math.floor(asOf));
  const entryFor = (id: string) => {
    const entry = entries.get(id);
    return entry && Date.parse(entry.at) <= asOf ? entry : undefined;
  };
  if (entryEnd >= committedAt) {
    for (const id of ids) {
      if (entries.has(id)) continue;
      const points = await tryPrices(() => history.priceRange(id, committedAt, entryEnd, signal), signal);
      const entry = firstEntry(points, committedAt, entryEnd);
      if (entry) entries.set(id, entry);
    }
  }
  const ratios = new Map<string, Map<Horizon, number>>();
  if (matured.length) {
    const byDate = new Map(matured.map(target => [target.historyDate, target.days]));
    for (const id of ids) {
      const entry = entryFor(id);
      if (!entry) continue;
      const closes = await tryPrices(
        () => history.priceHistory(id, matured[0]!.historyDate, matured.at(-1)!.historyDate, signal), signal);
      const values = new Map<Horizon, number | null>();
      for (const { date, priceUsd } of closes) {
        const days = byDate.get(date);
        if (days === undefined || !Number.isFinite(priceUsd) || priceUsd < 0) continue;
        values.set(days, !values.has(days) || values.get(days) === priceUsd ? priceUsd : null);
      }
      const priced = new Map<Horizon, number>();
      for (const [days, price] of values) {
        const value = price === null ? null : finite(price / entry.priceUsd);
        if (value !== null) priced.set(days, value);
      }
      ratios.set(id, priced);
    }
  }

  const assetReturn = (id: string, days: Horizon) => {
    const ratio = ratios.get(id)?.get(days);
    return ratio === undefined ? null : ratio - 1;
  };
  const picks = majority.map((pick): PickScores => {
    const { assetId, benchmark } = pick;
    const benchmarkId = benchmark === null ? null : BENCHMARKS[benchmark];
    const entered = entryFor(assetId) !== undefined;
    const benchmarkEntered = benchmarkId !== null && entryFor(benchmarkId) !== undefined;
    return {
      ...pick,
      start: { priceUsd: start(assetId), snapshotAt: snapshot.get(assetId)!.fetchedAt },
      horizons: targets.map(({ days, closeTime, matured }) => {
        const picked = assetReturn(assetId, days);
        const holding = benchmarkId === null ? null : assetReturn(benchmarkId, days);
        const excess = picked === null || holding === null ? null : finite(picked - holding);
        return { days, closeAt: date(closeTime), matured, assetReturn: figure(picked, 1, matured && entered),
          benchmarkReturn: benchmarkId === null ? null : figure(holding, 1, matured && benchmarkEntered),
          excessReturn: benchmarkId === null ? null : figure(excess, 1, matured && entered && benchmarkEntered) };
      }),
    };
  });
  const assets = [...mentions].sort(([a], [b]) => compare(a, b)).map(([assetId, count]): AssetMentions => ({
    assetId, mentions: count, points: [
      { days: 0, ...figure(100, count, entryFor(assetId) !== undefined) },
      ...targets.map(({ days, matured }) => {
        const ratio = ratios.get(assetId)?.get(days);
        return { days, ...figure(ratio === undefined ? null : finite(100 * ratio), count, matured && entryFor(assetId) !== undefined) };
      }),
    ],
  }));
  return preserveScoredCloses({ schema: SCORE_SCHEMA, identity, readerVersion: readings.version, modelFileSha256: readings.modelFileSha256,
    ...(readings.readerModel && { readerModel: readings.readerModel }),
    committedAt: date(committedAt), entries: [...entries].sort(([a], [b]) => compare(a, b))
      .map(([assetId, entry]) => ({ assetId, ...entry })), unread: readings.slots.filter(slot => slot.unread).length,
    horizons: targets.map(({ days, closeTime }) => ({ days, closeAt: date(closeTime) })),
    models: models.map(model => ({ ...model, unread: unread.get(model.memberId) ?? 0 })), picks, assets }, previous);
}

async function tryPrices<T>(get: () => Promise<T[]>, signal: AbortSignal): Promise<T[]> {
  try {
    const prices = await get();
    signal.throwIfAborted();
    return prices;
  } catch {
    signal.throwIfAborted();
    return [];
  }
}
