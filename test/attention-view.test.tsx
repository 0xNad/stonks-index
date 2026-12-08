import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AttentionMovers } from "../site/app/visibility/attention-movers";
import { BoardQuestionView } from "../site/lib/board-question";
import { homeShare, shareImageAlt } from "../site/lib/share-content";
import type { Proof } from "../src/core/types";
import { publishHome } from "../src/publish/home";
import { measureAttention } from "../src/core/attention";
import type { VisibilityPayload, VisibilityRound } from "../src/core/visibility";
import type { RoundReadings } from "../src/readings";
import { compareMatchedRounds, describeComparison, matchedAnalyzedQuestions } from "../src/readings/comparison";
import { measureRound } from "../src/readings/measures";

const prior = (await Bun.file(new URL("../data/readings/reader-1/2026-12-03.json", import.meta.url)).json()) as RoundReadings;
const proof = await Bun.file(new URL("../data/proofs/2026-12-03.json", import.meta.url)).json() as Proof;
const published = (await Bun.file(new URL("../data/site/visibility.json", import.meta.url)).json()) as VisibilityPayload;
const first = published.rounds.find(({ roundId }) => roundId === prior.identity.roundId)!;
const baselineAttention = measureAttention(first);
const roundId = "2026-12-04";
const grok = { id: "grok", label: "Grok", model: "synthetic-grok", route: "synthetic" };

test("a synthetic round two from round one shows Grok's first picks outside movers", () => {
  const copyGpt = prior.slots.filter(({ member }) => member === "gpt").map(slot => ({
    ...slot, member: grok.id, id: `${grok.id}/${slot.question}/${slot.sample}`,
  }));
  const current: RoundReadings = { ...prior, identity: { ...prior.identity, roundId, sequence: 2 },
    panel: [...prior.panel, grok], slots: [...prior.slots, ...copyGpt] };
  const duplicateGpt = <T extends { memberId: string }>(models: T[]): T[] =>
    [...models, ...models.filter(({ memberId }) => memberId === "gpt").map(model => ({ ...model, memberId: grok.id }))];
  const gpt = first.models.find(({ id }) => id === "gpt")!;
  const second: VisibilityRound = { ...first, roundId, sequence: 2,
    analyzedAnswers: first.analyzedAnswers + gpt.analyzedAnswers, models: [...first.models, { ...gpt, id: grok.id, label: grok.label }],
    assets: first.assets.map(asset => ({ ...asset, models: duplicateGpt(asset.models),
      questions: asset.questions.map(question => ({ ...question, models: duplicateGpt(question.models) })) })),
  };
  const matches = matchedAnalyzedQuestions(current, prior, measureRound(current), measureRound(prior));
  const details = describeComparison(current, prior, first, matches);
  const attention = measureAttention(second, first, matches, details);
  expect(Object.values(attention.movers).flat()).toEqual([]);
  expect(compareMatchedRounds(current, prior)?.open?.moves).toEqual([]);
  const grokComparison = details.models.find(({ id }) => id === grok.id);
  expect(grokComparison).toMatchObject({ status: "new", before: 0, after: 17 });
  expect(grokComparison?.picks).toContainEqual({ id: "bitcoin", name: "Bitcoin", symbol: "btc", count: 6 });
  const result = renderToStaticMarkup(<AttentionMovers attention={attention} current={second} previous={first} />);
  expect(result).toContain("Round 2 vs round 1 (3 Dec), Claude and GPT. Grok&#x27;s first round is shown separately.");
  expect(result).toContain("No changes met the attention criteria in this comparison.");
  const baseline = renderToStaticMarkup(<AttentionMovers attention={baselineAttention} current={first} />);
  expect(baseline).toBe("");
});

test("a model absent from round two is missing without dropping its prior picks", () => {
  const current: RoundReadings = { ...prior, identity: { ...prior.identity, roundId, sequence: 2 },
    panel: prior.panel.filter(({ id }) => id !== "gpt"), slots: prior.slots.filter(({ member }) => member !== "gpt") };
  const comparison = compareMatchedRounds(current, prior)!;
  expect(comparison.details.models).toContainEqual({ id: "gpt", label: "GPT", status: "missing", before: 46, after: 0 });
  expect(comparison.open?.moves).toEqual([]);
});

test("the board separates a tracking change even when both rounds pick the same token", () => {
  const current: RoundReadings = { ...prior, identity: { ...prior.identity, roundId, sequence: 2 } };
  const tracked = { id: "bitcoin", name: "Bitcoin", symbol: "btc" };
  const comparison = compareMatchedRounds(current, prior, undefined, undefined,
    { previous: first, tracking: { entering: [], leaving: [tracked] } })!;
  expect(comparison.details.tracking.leaving).toEqual([tracked]);
  expect(comparison.open?.moves).toEqual([]);
  expect(comparison.changes).toEqual([]);
});

test("unread GPT stays on panel and a first-round Grok with unavailable calls stays new", () => {
  const current: RoundReadings = { ...prior, identity: { ...prior.identity, roundId, sequence: 2 },
    panel: [...prior.panel, grok], slots: [
      ...prior.slots.map(slot => slot.member === "gpt" && slot.terminal === "answer"
        ? { ...slot, reading: null, unread: "invalid-reading" as const } : slot),
      { id: "grok/open-crypto/1", member: "grok", question: "open-crypto", sample: 1, terminal: "member-unavailable", reading: null },
    ] };
  const comparison = compareMatchedRounds(current, prior)!;
  expect(comparison.details.models).toContainEqual({ id: "gpt", label: "GPT", status: "no-analyzed", before: 46, after: 0 });
  expect(comparison.details.models).toContainEqual({ id: "grok", label: "Grok", status: "new", before: 0, after: 0,
    picks: [], noAnalyzedAnswers: true, allCallsUnavailable: true });
  expect(comparison.open?.moves).toEqual([]);
  const second = { ...first, roundId, sequence: 2 };
  const matches = matchedAnalyzedQuestions(current, prior, measureRound(current), measureRound(prior));
  const attention = measureAttention(second, first, matches, comparison.details);
  const html = renderToStaticMarkup(<AttentionMovers attention={attention} current={second} previous={first} />);
  expect(html).toContain("GPT has no analyzed answers this round.");
  expect(html).not.toContain("GPT is missing");
  expect(html).toContain("Grok&#x27;s first round is shown separately.");
  expect(html).toContain("No analyzed answers this round. All calls were unavailable.");
  expect(Object.values(attention.movers).flat()).toEqual([]);

  const gptUnavailable: RoundReadings = { ...current, slots: current.slots.map(slot => slot.member === "gpt"
    ? { id: slot.id, member: slot.member, question: slot.question, sample: slot.sample, terminal: "member-unavailable", reading: null }
    : slot) };
  expect(compareMatchedRounds(gptUnavailable, prior)?.details.models.find(({ id }) => id === "gpt"))
    .toMatchObject({ status: "no-analyzed", before: 46, after: 0 });

  const third = { ...current, identity: { ...current.identity, roundId: "2026-12-05", sequence: 3 } };
  const afterFailedDebut = compareMatchedRounds(third, prior, undefined, undefined,
    { previous: current.identity, panels: [current.panel, prior.panel] })!;
  expect(afterFailedDebut.details.models.find(({ id }) => id === grok.id)?.status).toBe("no-analyzed");
});

test("a dropped pick off the board keeps its rate, both sample sizes and small-sample mark", () => {
  const identity = { ...prior.identity, roundId, sequence: 2 };
  const current: RoundReadings = { ...prior, identity, slots: prior.slots.map(slot => {
    if (slot.question !== "open-crypto" || !slot.reading) return slot;
    if (slot.member === "claude" && slot.sample === 1) return { ...slot, terminal: "member-unavailable", reading: null };
    return { ...slot, reading: { ...slot.reading, names: slot.reading.names.filter(name => name.resolution?.assetId !== "bitcoin") } };
  }) };
  const { board } = publishHome({ ...proof, ...identity }, current, [prior]);
  const question = board!.questions.find(({ id }) => id === "open-crypto")!;
  expect(question.rows.some(({ asset }) => asset.id === "bitcoin")).toBe(false);
  expect(question.dropped.find(({ id }) => id === "bitcoin")?.matchedTrend).toEqual({
    before: { count: 3, of: 6, share: 0.5 }, after: { count: 0, of: 5, share: 0 }, smallSample: true,
  });
  const html = renderToStaticMarkup(<BoardQuestionView data={question} models={board!.members} prior={prior.identity.roundId} />);
  expect(html).toMatch(/href="\/assets\/bitcoin\/?"[^>]*>.*?<\/a> <small[^>]*>50\.0% to 0\.0% · 3 of 6 to 0 of 5 answers · Small sample<\/small>/);
});

test("a share preview dates newly named tokens and names the intervening missed day", () => {
  const home = publishHome(proof, prior);
  const date = "2026-12-05";
  const summary = { roundId: date, analyzedAnswers: 3, matchedAnswers: 3 };
  const before = { named: 0, picked: 0, namedShare: 0, pickedShare: 0 };
  const after = { ...before, named: 1, namedShare: 1 / 3 };
  const share = homeShare({ ...home, round: { ...home.round!, roundId: date, sequence: 2 } }, {
    before: { ...summary, roundId: first.roundId }, after: summary, reason: null,
    movers: { ...baselineAttention.movers, newlyNamed: [
      { id: "shiba-inu", name: "Shiba Inu", symbol: "shib", rank: 1, before, after, smallSample: true },
    ] },
  });
  const text = "New in AI answers: SHIB · vs 2026-12-03. No round on 4 Dec.";
  expect(share.attentionLine).toBe(text);
  expect(shareImageAlt(share)).toContain(text);
});
