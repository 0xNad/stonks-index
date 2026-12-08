import { compareMatchedRounds } from "../readings/comparison";
import type { PublishedComparison } from "../readings/comparison";
import { measureRound } from "../readings";
import type { RoundReadings } from "../readings";

type Measures = ReturnType<typeof measureRound>;
type Member = Measures["members"][number];
type Assets = RoundReadings["assets"];

export type PublishedAsset = Pick<Assets[string], "id" | "name" | "symbol">;

export function assetLabel({ id, name, symbol }: Assets[string]): PublishedAsset {
  return { id, name, symbol };
}

export function orderedReadings(rounds: readonly RoundReadings[]): RoundReadings[] {
  const ordered = [...rounds].sort((a, b) => a.identity.sequence - b.identity.sequence);
  for (const [index, round] of ordered.entries()) {
    const previous = ordered[index - 1]?.identity;
    const { sequence, roundId } = round.identity;
    if (sequence < 1 || (previous && (sequence === previous.sequence || roundId <= previous.roundId))) {
      throw new Error("Publishers require distinct prospective rounds");
    }
  }
  return ordered;
}

/** Count open-question picks from the scored marks, keeping denominators for each member. */
export function openPickCounts(round: RoundReadings, measures = measureRound(round)) {
  const openIds = new Set(round.questions.filter(question => question.group === "open").map(question => question.id));
  const members = new Map(round.panel.map(({ id }) => [id, { answers: 0, unread: 0, picks: new Map<string, number>() }]));
  const picks = new Map<string, number>();
  let answers = 0;
  let unread = 0;
  for (const question of measures.questions) {
    if (!openIds.has(question.questionId)) continue;
    answers += question.coverage.analyzed;
    unread += question.coverage.unread;
    for (const { memberId, coverage } of question.members) {
      const member = members.get(memberId)!;
      member.answers += coverage.analyzed;
      member.unread += coverage.unread;
    }
    for (const asset of question.board) {
      if (!asset.picks) continue;
      picks.set(asset.assetId, (picks.get(asset.assetId) ?? 0) + asset.picks);
      for (const { memberId, pickRate } of asset.members) {
        if (!pickRate.count) continue;
        const names = members.get(memberId)!.picks;
        names.set(asset.assetId, (names.get(asset.assetId) ?? 0) + pickRate.count);
      }
    }
  }
  return { answers, unread, picks, members };
}

export type PublishedMind = {
  id: string;
  label: string;
  model: string;
  tool: string;
  coverage: Member["coverage"];
  directness: Member["directness"];
  namesWhileDeclining: Member["namesWhileDeclining"];
  longTailDepth: Member["longTailDepth"];
  repeatability: { value: number | null; questions: number; pairs: number };
  betweenRounds: { value: number | null; count: number; before?: number; after?: number; smallSample?: boolean };
  yesMan: (NonNullable<Member["yesMan"]> & { roundId: string }) | null;
  uniquePicks: (PublishedAsset & { count: number; of: number })[];
  sources: Member["sources"];
};

export interface MindsPayload {
  schema: "stonks-index/site-minds/2";
  roundId: string | null;
  previousRoundId: string | null;
  coverage: Measures["coverage"] | null;
  openMembers: number;
  members: PublishedMind[];
}

/** Write the returned payload to data/site/minds.json. Input is validated committed readings. */
export function publishMinds(rounds: readonly RoundReadings[], published?: PublishedComparison): MindsPayload {
  const ordered = orderedReadings(rounds);
  const latest = ordered.at(-1);
  const empty = { schema: "stonks-index/site-minds/2", roundId: null, previousRoundId: null,
    coverage: null, openMembers: 0, members: [] } as const;
  if (!latest) return { ...empty, members: [] };
  const previous = ordered.at(-2);
  const measures = measureRound(latest);
  const comparison = compareMatchedRounds(latest, previous, measures, undefined, published, ordered.slice(0, -1));
  const open = openPickCounts(latest, measures);
  const framing = ordered.findLast(round => round.questions.some(question => question.group === "framing"));
  const framingMeasures = framing === latest ? measures : framing && measureRound(framing);
  const framingPins = new Map(framing?.panel.map(({ id, model }) => [id, model]));
  const namedBy = new Map<string, number>();
  for (const { picks } of open.members.values()) {
    for (const id of picks.keys()) namedBy.set(id, (namedBy.get(id) ?? 0) + 1);
  }

  return {
    schema: empty.schema, roundId: latest.identity.roundId,
    previousRoundId: comparison?.previousRoundId ?? null, coverage: measures.coverage,
    openMembers: [...open.members.values()].filter(member => member.answers > 0).length,
    members: latest.panel.map(({ id, label, model, route }) => {
      const current = measures.members.find(member => member.memberId === id)!;
      const { answers, picks } = open.members.get(id)!;
      const overlap = comparison?.overlap.get(id) ?? [];
      const framingScore = framingPins.get(id) === model
        ? framingMeasures?.members.find(member => member.memberId === id)?.yesMan : null;
      const uniquePicks = [...picks].filter(([assetId]) => namedBy.get(assetId) === 1)
        .sort(([a, x], [b, y]) => y - x || a.localeCompare(b, "en")).slice(0, 3)
        .map(([assetId, count]) => ({ ...assetLabel(latest.assets[assetId]!), count, of: answers }));
      return {
        id, label, model, tool: route, coverage: current.coverage,
        directness: current.directness, namesWhileDeclining: current.namesWhileDeclining,
        longTailDepth: current.longTailDepth,
        repeatability: { value: current.repeatability.value, questions: current.repeatability.count,
          pairs: current.repeatability.perQuestion.reduce((sum, question) => sum + question.count, 0) },
        betweenRounds: { value: overlap.length ? overlap.reduce((sum, item) => sum + item.value, 0) / overlap.length : null,
          count: overlap.length, ...(overlap.length && {
            before: overlap.reduce((sum, item) => sum + item.before, 0), after: overlap.reduce((sum, item) => sum + item.after, 0),
            smallSample: overlap.some(item => item.smallSample),
          }) },
        yesMan: framing && framingScore ? { ...framingScore, roundId: framing.identity.roundId } : null,
        uniquePicks,
        sources: { ...current.sources, domains: current.sources.domains.slice(0, 5) },
      };
    }),
  };
}
