import type { HomeAsset, HomeBoard, HomeChange, HomeData, HomeSample, HomeSignal, MatchedPickChange } from "../core/home";
import { answerCoverage, sumAnswerCoverage } from "../core/answer-coverage";
import { answerDisplay } from "../core/answer-display";
import { RunError } from "../core/errors";
import { datedCoverage, solanaCoverageApplies, solanaLiquidityFlag } from "../core/onchain-coverage";
import type { CoverageFile } from "../core/onchain-coverage";
import type { Asset, Proof } from "../core/types";
import { measureRound, unreadByMember } from "../readings";
import type { PublishedComparison } from "../readings/comparison";
import { compareMatchedRounds } from "../readings/comparison";
import type { RoundReadings, SlotReading } from "../readings";
import { orderedReadings } from "./minds";

function publicAsset({ id, name, symbol, rank, change7dPct }: Asset): HomeAsset {
  return { id, name, symbol, rank, change7dPct };
}

function sample(slot: SlotReading, assetId: string): HomeSample {
  const { id: slotId, sample, terminal, reading } = slot;
  if (terminal !== "answer") return { sample, slotId, status: terminal === "held" ? "held" : "unavailable" };
  if (slot.unread) return { sample, slotId, status: "unread" };
  if (!reading || reading.type === "error") return { sample, slotId, status: "unreadable" };
  const names = reading.names.filter(name => !name.house && name.resolution?.assetId === assetId);
  const match = names.find(name => name.strength === "pick") ?? names[0];
  return { sample, slotId, status: "answer", strength: match?.strength ?? null, opening: reading.firstSentence,
    quote: match?.quote ?? null };
}

function assetOrder(a: HomeAsset, b: HomeAsset): number {
  return (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.id.localeCompare(b.id, "en");
}

function unresolvedNames(slots: readonly SlotReading[]): HomeBoard["questions"][number]["unresolved"] {
  const counts = new Map<string, number>();
  for (const { reading } of slots) {
    const names = new Set(reading?.names.filter(name => !name.house && !name.resolution)
      .map(({ name }) => answerDisplay(name) || name));
    for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, answers]) => ({ name, answers }))
    .sort((a, b) => b.answers - a.answers || a.name.localeCompare(b.name, "en"));
}

function pickEvidence({ before, after, smallSample }: MatchedPickChange): MatchedPickChange {
  return { before, after, smallSample };
}

function makeBoard(current: RoundReadings, history: readonly RoundReadings[], coverage?: CoverageFile | null,
  published?: PublishedComparison): HomeBoard {
  const measures = measureRound(current);
  const unread = unreadByMember(current.slots);
  const ordered = orderedReadings([...history, current]);
  if (ordered.at(-1) !== current) throw new RunError("Reading history must contain distinct earlier rounds");
  const earlier = ordered.slice(0, -1);
  const previous = earlier.at(-1);
  const comparison = compareMatchedRounds(current, previous, measures, undefined, published, earlier);
  const currentAssets = current.assets;
  const knownAssets = new Map(earlier.flatMap(item => Object.entries(item.assets)));
  for (const [id, asset] of Object.entries(currentAssets)) knownAssets.set(id, asset);
  const name = (id: string) => publicAsset(knownAssets.get(id)!);
  const signals: HomeSignal[] = (comparison?.open?.moves ?? []).map(({ assetId, kind, before, after, change, smallSample }) =>
    ({ asset: name(assetId), kind, current: after, prior: before, change, smallSample }));

  const changes = comparison?.changes ?? [];
  const visibleChanges: HomeChange[] = [
    ...changes.filter(change => change.kind === "model"),
    ...changes.filter(change => change.kind === "verdict"),
    ...changes.filter(change => change.kind === "majority")
      .sort((a, b) => b.added.length + b.dropped.length - a.added.length - a.dropped.length)
      .map(change => ({ ...change, added: change.added.map(name), dropped: change.dropped.map(name) })),
  ];

  const questions = new Map(current.questions.map(question => [question.id, question]));
  const boardQuestions = measures.questions.flatMap(measure => {
    const question = questions.get(measure.questionId)!;
    if (question.group !== "open") return [];
    const slots = current.slots.filter(slot => slot.question === question.id);
    const matched = comparison?.byQuestion.get(question.id);
    const trends = new Map(matched?.moves.map(move => [move.assetId, move]));
    const rows = measure.board.map(({ assetId, picks, fallbacks, answers, mindshare, members }) => {
      const matchedTrend = trends.get(assetId);
      const trend = matchedTrend?.kind ?? null;
      const memberRows = members.map(({ memberId, pickRate, majority, fallbacks }) => ({
        id: memberId, pickRate, majority, fallbacks,
        samples: slots.filter(slot => slot.member === memberId).sort((a, b) => a.sample - b.sample)
          .map(slot => sample(slot, assetId)),
      }));
      const onchain = datedCoverage(coverage, assetId);
      const homeChain = onchain?.homeChain ?? currentAssets[assetId]!.homeChain;
      const solanaLiquidity = solanaCoverageApplies({ id: assetId, homeChain }, !!onchain || question.id === "open-solana")
        ? solanaLiquidityFlag(onchain?.metrics) : null;
      return { asset: name(assetId), picks, fallbacks, answers, mindshare, trend,
        ...(matchedTrend && { matchedTrend: pickEvidence(matchedTrend) }),
        solanaLiquidity, members: memberRows } as const;
    }).sort((a, b) => b.picks - a.picks || b.fallbacks - a.fallbacks || assetOrder(a.asset, b.asset));
    const onBoard = new Set(rows.map(row => row.asset.id));
    const dropped = (matched?.moves ?? []).filter(move => move.kind === "dropped" && !onBoard.has(move.assetId))
      .map(move => ({ ...name(move.assetId), matchedTrend: pickEvidence(move) }));
    return [{ id: question.id, text: question.text, coverage: publicCoverage(measure.coverage), rows, dropped,
      comparison: matched?.coverage ?? null, unresolved: unresolvedNames(slots),
      activeMembers: measure.members.filter(({ coverage }) => coverage.analyzed > 0).length,
      members: measure.members.map(({ memberId, coverage }) => ({ id: memberId, coverage: publicCoverage(coverage) })) }];
  });
  const basket = measures.questions.flatMap(measure => {
    if (!measure.verdict) return [];
    const questionId = measure.questionId;
    return [{ questionId, text: questions.get(questionId)!.text, coverage: answerCoverage(measure.coverage),
      members: current.panel.map(({ id }) => ({
      id, stances: current.slots.filter(slot => slot.question === questionId && slot.member === id)
        .sort((a, b) => a.sample - b.sample).flatMap(slot => slot.reading?.stance ? [slot.reading.stance] : []),
    })) }];
  });
  const framingRound = [current, ...earlier.toReversed()].find(round => round.questions.some(question => question.group === "framing"));
  const framingMeasures = framingRound && (framingRound === current ? measures : measureRound(framingRound));
  const framingIds = new Set(framingRound?.questions.filter(question => question.group === "framing").map(question => question.id));

  return {
    unread: current.slots.filter(slot => slot.unread).length,
    members: current.panel.map(({ id, label, model }) => {
      const { count, of, share } = measures.members.find(member => member.memberId === id)!.longTailDepth;
      return { id, label, model, longTail: { count, of, share }, unread: unread.get(id) ?? 0 };
    }),
    signals, openComparison: comparison?.open?.coverage ?? null, previousRoundId: comparison?.previousRoundId ?? null,
    ...(comparison && { comparison: comparison.details }),
    index: {
      value: measures.index.value, band: measures.index.band, answers: measures.index.answers,
      activeMembers: new Set(current.slots.filter(slot => basket.some(item => item.questionId === slot.question)
        && slot.reading?.stance != null).map(slot => slot.member)).size,
      assets: measures.index.assets, basketSize: measures.index.basketSize, coverage: answerCoverage(measures.index.coverage),
      refusals: measures.index.refusals,
      change: comparison?.indexChange ?? null,
      ...(comparison?.indexSamples && { matchedSamples: comparison.indexSamples }),
    },
    changes: visibleChanges, questions: boardQuestions, basket,
    framing: framingRound && framingMeasures ? {
      roundId: framingRound.identity.roundId,
      members: framingMeasures.members.flatMap(({ memberId, yesMan }) => yesMan ? [{
        id: memberId, value: yesMan.value, buyers: yesMan.buyers, sellers: yesMan.sellers,
        coverage: sumAnswerCoverage(framingMeasures.questions.filter(question => framingIds.has(question.questionId))
          .flatMap(question => question.members.filter(member => member.memberId === memberId)
            .map(member => answerCoverage(member.coverage)))),
      }] : []),
    } : null,
  };
}

function publicCoverage(coverage: ReturnType<typeof measureRound>["questions"][number]["coverage"]) {
  const { failed, readerErrors, refused } = coverage;
  return { ...answerCoverage(coverage), failed, readerErrors, refused };
}

/** The latest proof stays visible while its readings are pending. */
export function publishHome(proof: Proof | null, current: RoundReadings | null,
  history: readonly RoundReadings[] = [], coverage?: CoverageFile | null, published?: PublishedComparison): HomeData {
  if (current && (!proof || current.identity.roundId !== proof.roundId || current.identity.sequence !== proof.sequence
    || current.identity.answersSha256 !== proof.answersSha256 || current.identity.marketSha256 !== proof.marketSha256)) {
    throw new RunError("Home readings must match the latest proof");
  }
  return {
    schema: "stonks-index/home/1",
    round: proof && {
      roundId: proof.roundId, sequence: proof.sequence, cluster: proof.cluster,
      committedAt: new Date(proof.blockTime * 1_000).toISOString(),
    },
    board: current && makeBoard(current, history, coverage, published),
  };
}
