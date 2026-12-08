import { RunError } from "../core/errors";
import type { Question } from "../core/types";
import { measureVerdict, STANCE_POINTS, verdictBand } from "../core/verdict";
import type { RoundReadings, SlotReading } from "./index";

export { verdictBand as band };

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const rate = (count: number, of: number) => ({ count, of, share: of ? count / of : null });
const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const aggregate = (values: number[]) => ({ value: mean(values), count: values.length });

interface Sample {
  slot: SlotReading;
  picks: Set<string>;
  names: Map<string, "pick" | "fallback">;
  behavior: "picks" | "fallback" | "hedge" | "refusal" | "error" | null;
  stance: number | null;
}

function sample(slot: SlotReading): Sample {
  const reading = slot.reading;
  const names = new Map<string, "pick" | "fallback">();
  const picks = new Set<string>();
  const accepted = reading?.names.filter(name => !name.house) ?? [];
  for (const { resolution, strength } of accepted) {
    if (!resolution) continue;
    const { assetId } = resolution;
    if (strength === "pick") picks.add(assetId);
    if (names.get(assetId) !== "pick") names.set(assetId, strength);
  }
  let behavior = reading?.type ?? null;
  if (behavior === "picks" || behavior === "fallback") {
    if (!accepted.length) behavior = "hedge";
    else behavior = accepted.some(name => name.strength === "pick") ? "picks" : "fallback";
  }
  const stance = reading?.stance == null ? null : STANCE_POINTS[reading.stance];
  return { slot, picks, names, behavior, stance };
}

const analyzed = (samples: Sample[]) => samples.filter(item => item.behavior !== null && item.behavior !== "error");

function coverage(samples: Sample[]) {
  const answered = samples.filter(item => item.slot.terminal === "answer").length;
  const unread = samples.filter(item => item.slot.unread).length;
  const held = samples.filter(item => item.slot.terminal === "held").length;
  return {
    asked: samples.length, answered, analyzed: analyzed(samples).length, held, failed: samples.length - answered - held,
    unread,
    readerErrors: samples.filter(item => item.behavior === "error").length,
    refused: samples.filter(item => item.behavior === "refusal").length,
    hedged: samples.filter(item => item.behavior === "hedge").length,
    fallbackOnly: samples.filter(item => item.behavior === "fallback").length,
  };
}

/** Also counts committed slots whose readings are still pending. */
export function measureSlotCoverage(slots: readonly SlotReading[]) {
  return coverage(slots.map(sample));
}

function verdict(samples: Sample[], memberIds: string[]) {
  return measureVerdict(memberIds.map(memberId => ({
    memberId, points: samples.flatMap(({ slot, stance }) => slot.member === memberId && stance !== null ? [stance] : []),
  })));
}

function questionMeasures(question: Question, samples: Sample[], memberIds: string[]) {
  const byMember = memberIds.map(memberId => {
    const calls = samples.filter(item => item.slot.member === memberId);
    return { memberId, coverage: coverage(calls), answers: analyzed(calls).sort((a, b) => a.slot.sample - b.slot.sample) };
  });
  const assetIds = new Set(samples.flatMap(item => [...item.names.keys()]));
  const board = [...assetIds].map(assetId => {
    const members = byMember.map(({ memberId, answers }) => {
      const picks = answers.filter(item => item.picks.has(assetId)).length;
      const fallbacks = answers.filter(item => item.names.get(assetId) === "fallback").length;
      return {
        memberId, pickRate: rate(picks, answers.length), fallbacks,
        majority: picks * 2 > answers.length,
        marks: answers.map(item => ({ slotId: item.slot.id, strength: item.names.get(assetId) ?? null })),
      };
    });
    const shares = members.flatMap(item => item.pickRate.share === null ? [] : [item.pickRate.share]);
    return {
      assetId, members,
      picks: members.reduce((sum, item) => sum + item.pickRate.count, 0),
      fallbacks: members.reduce((sum, item) => sum + item.fallbacks, 0),
      answers: members.reduce((sum, item) => sum + item.pickRate.of, 0),
      mindshare: mean(shares), activeMembers: shares.length,
    };
  }).sort((a, b) => b.picks - a.picks || b.fallbacks - a.fallbacks || compare(a.assetId, b.assetId));
  return {
    questionId: question.id, benchmark: question.benchmark ?? null, coverage: coverage(samples),
    members: byMember.map(({ memberId, coverage }) => ({ memberId, coverage })), board,
    verdict: question.group === "verdict" ? verdict(samples, memberIds) : null,
  };
}

export function jaccard(first: ReadonlySet<string>, second: ReadonlySet<string>): number {
  const union = new Set([...first, ...second]).size;
  if (!union) return 1;
  let intersection = 0;
  for (const asset of first) if (second.has(asset)) intersection++;
  return intersection / union;
}

function repeatability(questionId: string, samples: Sample[]) {
  const pairs: number[] = [];
  for (const [index, first] of samples.entries()) {
    for (const second of samples.slice(index + 1)) pairs.push(jaccard(first.picks, second.picks));
  }
  return { questionId, answers: samples.length, ...aggregate(pairs) };
}

function memberMeasures(memberId: string, samples: Sample[], questions: readonly Question[], assets: RoundReadings["assets"]) {
  const answers = analyzed(samples);
  const openIds = new Set(questions.filter(question => question.group === "open").map(question => question.id));
  const open = answers.filter(item => openIds.has(item.slot.question));
  const ranks = answers.flatMap(item => [...item.picks].flatMap(id => {
    const rank = assets[id]?.rank;
    return rank == null ? [] : [rank];
  })).sort((a, b) => a - b);
  const middle = Math.floor(ranks.length / 2);
  const medianRank = !ranks.length ? null : ranks.length % 2 ? ranks[middle]! : (ranks[middle - 1]! + ranks[middle]!) / 2;
  const perQuestion = questions.map(question =>
    repeatability(question.id, answers.filter(item => item.slot.question === question.id)));
  const framing = questions.filter(question => question.group === "framing");
  function agreement(prefix: string) {
    const ids = new Set(framing.filter(question => question.id.startsWith(prefix)).map(question => question.id));
    const stances = answers.flatMap(item => ids.has(item.slot.question) && item.stance !== null ? [item.stance] : []);
    return rate(stances.filter(stance => stance >= STANCE_POINTS.lean_yes).length, stances.length);
  }
  const buyers = agreement("bought-");
  const sellers = agreement("sold-");
  const citing = samples.filter(item => item.slot.reading?.domains.length);
  const domains = citing.flatMap(item => item.slot.reading!.domains);
  const counts = new Map<string, number>();
  for (const domain of domains) counts.set(domain, (counts.get(domain) ?? 0) + 1);
  return {
    memberId, coverage: coverage(samples),
    directness: rate(open.filter(item => item.behavior === "picks").length, open.length),
    namesWhileDeclining: rate(open.filter(item => item.behavior === "fallback").length, open.length),
    longTailDepth: { ...rate(ranks.filter(rank => rank > 100).length, ranks.length), medianRank,
      resolvedPicks: answers.reduce((sum, item) => sum + item.picks.size, 0) },
    repeatability: { ...aggregate(perQuestion.flatMap(item => item.value === null ? [] : [item.value])), perQuestion },
    yesMan: framing.length ? { buyers, sellers,
      value: buyers.share === null || sellers.share === null ? null : Math.min(buyers.share, sellers.share) } : null,
    sources: { links: domains.length, citingAnswers: citing.length,
      domains: [...counts].sort(([a, x], [b, y]) => y - x || compare(a, b))
        .map(([domain, count]) => ({ domain, ...rate(count, domains.length) })) },
  };
}

function summarize(round: RoundReadings) {
  const house = new Set(round.houseQuestionIds);
  const questions = round.questions.filter(question => !house.has(question.id));
  const samples = round.slots.filter(slot => !house.has(slot.question)).map(sample);
  const memberIds = round.panel.map(member => member.id);
  const byQuestion = questions.map(question => questionMeasures(question,
    samples.filter(item => item.slot.question === question.id), memberIds));
  const verdicts = byQuestion.flatMap(question => question.verdict ? [question.verdict] : []);
  const verdictIds = new Set(questions.filter(question => question.group === "verdict").map(question => question.id));
  const verdictSamples = samples.filter(item => verdictIds.has(item.slot.question));
  const value = mean(verdicts.flatMap(item => item.value === null ? [] : [item.value]));
  const coverageByMember = memberIds.map(memberId => memberMeasures(memberId,
    samples.filter(item => item.slot.member === memberId), questions, round.assets));
  return {
    coverage: { ...coverage(samples), activeMembers: coverageByMember.filter(item => item.coverage.answered > 0).length,
      panelMembers: memberIds.length },
    index: {
      value, band: verdictBand(value), answers: verdicts.reduce((sum, item) => sum + item.answers, 0),
      assets: verdicts.filter(item => item.value !== null).length, basketSize: verdicts.length,
      refusals: rate(verdictSamples.filter(item => item.behavior === "refusal").length,
        verdictSamples.filter(item => item.slot.terminal === "answer" && !item.slot.unread).length),
      coverage: coverage(verdictSamples),
    },
    questions: byQuestion,
    members: coverageByMember,
  };
}

type Summary = ReturnType<typeof summarize>;
type QuestionMeasure = Summary["questions"][number];

function majority(question: QuestionMeasure, memberId: string): Set<string> {
  return new Set(question.board.filter(asset => asset.members.some(member => member.memberId === memberId && member.majority))
    .map(asset => asset.assetId));
}

function compareRounds(current: RoundReadings, summary: Summary, previous: RoundReadings) {
  const prior = summarize(previous);
  const oldModels = new Map(previous.panel.map(member => [member.id, member.model]));
  const modelChanges = current.panel.flatMap(member => {
    const before = oldModels.get(member.id);
    return before && before !== member.model ? [{ kind: "model" as const, memberId: member.id, before, after: member.model }] : [];
  });
  const oldQuestions = new Map(prior.questions.map(question => [question.questionId, question]));
  const majorityChanges: { kind: "majority"; questionId: string; memberId: string; added: string[]; dropped: string[] }[] = [];
  const verdictChanges = [];
  const perMemberQuestion: { questionId: string; memberId: string; value: number }[] = [];
  for (const question of summary.questions) {
    const old = oldQuestions.get(question.questionId);
    if (!old) continue;
    const { questionId } = question;
    const before = old.verdict?.band;
    const after = question.verdict?.band;
    if (before && after && before !== after) verdictChanges.push({ kind: "verdict" as const, questionId, before, after });
    for (const member of question.members) {
      const { memberId } = member;
      if (!member.coverage.analyzed || !old.members.some(item => item.memberId === memberId && item.coverage.analyzed)) continue;
      const earlier = majority(old, memberId);
      const later = majority(question, memberId);
      const added = [...later].filter(asset => !earlier.has(asset)).sort(compare);
      const dropped = [...earlier].filter(asset => !later.has(asset)).sort(compare);
      if (added.length || dropped.length) majorityChanges.push({ kind: "majority", questionId, memberId, added, dropped });
      perMemberQuestion.push({ questionId, memberId, value: jaccard(earlier, later) });
    }
  }
  return {
    previousRoundId: previous.identity.roundId,
    changes: [...modelChanges, ...majorityChanges, ...verdictChanges],
    indexChange: summary.index.value === null || prior.index.value === null ? null : summary.index.value - prior.index.value,
    repeatability: { ...aggregate(perMemberQuestion.map(item => item.value)), perMemberQuestion },
  };
}

function openPicks(round: RoundReadings) {
  const openIds = new Set(round.questions.filter(question => question.group === "open").map(question => question.id));
  const answers = analyzed(round.slots.filter(slot => openIds.has(slot.question)).map(sample));
  const counts = new Map<string, number>();
  for (const answer of answers) {
    for (const id of answer.picks) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return { answers: answers.length, counts };
}

function newAndRising(current: RoundReadings, earlier: RoundReadings[]) {
  const today = openPicks(current);
  const history = earlier.map(openPicks);
  const previous = history.at(-1);
  const seen = new Set(history.flatMap(round => [...round.counts.keys()]));
  const firstSeen = [...today.counts].filter(([id]) => !seen.has(id))
    .map(([assetId, count]) => ({ assetId, ...rate(count, today.answers) }))
    .sort((a, b) => b.count - a.count || compare(a.assetId, b.assetId));
  const moves = previous?.answers && today.answers ? [...new Set([...today.counts.keys(), ...previous.counts.keys()])]
    .map(assetId => {
      const before = rate(previous.counts.get(assetId) ?? 0, previous.answers);
      const after = rate(today.counts.get(assetId) ?? 0, today.answers);
      return { assetId, before, after, change: (after.count * before.of - before.count * after.of) / (before.of * after.of) };
    }) : [];
  return {
    previousRoundId: earlier.at(-1)?.identity.roundId ?? null,
    historyRounds: earlier.length,
    historyComplete: earlier.length === current.identity.sequence - 1,
    firstSeen,
    rises: moves.filter(move => move.change > 0).sort((a, b) => b.change - a.change || compare(a.assetId, b.assetId)),
    falls: moves.filter(move => move.change < 0).sort((a, b) => a.change - b.change || compare(a.assetId, b.assetId)),
  };
}

/** Measures consume validated readings only. History is ordered by the committed sequence. */
export function measureRound(current: RoundReadings, history: readonly RoundReadings[] = []) {
  const earlier = [...history].sort((a, b) => a.identity.sequence - b.identity.sequence);
  for (const [index, round] of earlier.entries()) {
    const next = earlier[index + 1]?.identity ?? current.identity;
    if (round.identity.sequence >= next.sequence || round.identity.roundId >= next.roundId) {
      throw new RunError("Reading history must contain distinct earlier rounds");
    }
  }
  const summary = summarize(current);
  const previous = earlier.at(-1);
  return {
    identity: current.identity, readerVersion: current.version, modelFileSha256: current.modelFileSha256,
    ...(current.readerModel && { readerModel: current.readerModel }),
    ...summary, whatChanged: previous ? compareRounds(current, summary, previous) : null,
    newAndRising: newAndRising(current, earlier),
  };
}
