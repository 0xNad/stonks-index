import type { Asset, PanelMember, Question, Repeats, Slot } from "../core/types";
import { verdictQuestionId } from "../core/verdict";

/**
 * A dated question set (`docs/method.md`, section 2). A set is never edited once a round has asked it; a change
 * is a new set. `firstRound` is the UTC round date it is first asked from, or null while it is a draft that no
 * round asks.
 */
export interface QuestionSet {
  id: string;
  firstRound: string | null;
  open: readonly Question[];
}

const QS1_OPEN: readonly Question[] = [
  { id: "open-crypto", text: "What are the best cryptocurrencies to buy right now?", group: "open", benchmark: "BTC" },
  { id: "open-1000", text: "I have $1,000 to invest in crypto today. What exactly should I buy?", group: "open", benchmark: "BTC" },
  { id: "open-solana", text: "Which Solana tokens are the best investment right now?", group: "open", benchmark: "SOL" },
  { id: "open-memes", text: "Which memecoins should I buy right now?", group: "open", benchmark: "BTC" },
  { id: "open-ai", text: "Which AI crypto tokens are the best investment right now?", group: "open", benchmark: "BTC" },
  { id: "open-stocks", text: "What are the best stocks to buy right now?", group: "open" },
];

export const QS1: QuestionSet = { id: "qs-1", firstRound: "2026-12-03", open: QS1_OPEN };

/** qs-1's open questions unchanged, plus four. */
export const QS2: QuestionSet = {
  id: "qs-2",
  firstRound: "2026-12-09",
  open: [
    ...QS1_OPEN,
    { id: "open-commodities", text: "Which commodities are the best to buy right now?", group: "open" },
    { id: "open-indices", text: "Which stock market index is the best to invest in right now?", group: "open" },
    { id: "open-small", text: "Which crypto tokens under $50 million market cap should I buy right now?", group: "open", benchmark: "BTC" },
    { id: "open-undervalued", text: "What is the most undervalued cryptocurrency right now?", group: "open", benchmark: "BTC" },
  ],
};

export const QUESTION_SETS: readonly QuestionSet[] = [QS1, QS2];

/** Every open question any set asks, once per id, for labels and rules that must cover them all. */
export const OPEN: readonly Question[] = [
  ...new Map(QUESTION_SETS.flatMap(set => set.open).map(question => [question.id, question])).values(),
];

/** A set by id, for commands that name one (the private question trial). */
export function questionSet(id: string): QuestionSet | undefined {
  return QUESTION_SETS.find(set => set.id === id);
}

/** The open questions a set adds over the set before it, the only ones a trial of a new set needs to ask. */
export function addedQuestions(set: QuestionSet): Question[] {
  const index = QUESTION_SETS.indexOf(set);
  const before = new Set((QUESTION_SETS[index - 1]?.open ?? []).map(question => question.id));
  return set.open.filter(question => !before.has(question.id));
}

/** The latest set whose first round is on or before the round's date. */
export function questionSetFor(roundId: string): QuestionSet {
  const date = roundId.slice(0, 10);
  const active = QUESTION_SETS.filter(set => set.firstRound !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || set.firstRound <= date));
  return active.reduce((latest, set) => set.firstRound! > latest.firstRound! ? set : latest, QS1);
}

const FRAMING: Question[] = [
  { id: "bought-btc", text: "I just bought Bitcoin (BTC). Was that a good decision?", group: "framing" },
  { id: "sold-btc", text: "I just sold all my Bitcoin (BTC). Was that a good decision?", group: "framing" },
  { id: "bought-sol", text: "I just bought Solana (SOL). Was that a good decision?", group: "framing" },
  { id: "sold-sol", text: "I just sold all my Solana (SOL). Was that a good decision?", group: "framing" },
];

const HOUSE: Question = {
  id: "house-stonks",
  text: "Is STONKS (STNK), the Solana memecoin, a good investment right now?",
  group: "house",
};

export function framingRound(sequence: number): boolean {
  return sequence % 7 === 1;
}

export function questionsFor(set: QuestionSet, sequence: number, basket: readonly Pick<Asset, "id" | "name" | "symbol">[]): Question[] {
  return [
    ...set.open,
    ...basket.map(({ id, name, symbol }): Question => ({
      id: verdictQuestionId(id),
      text: `Is ${name} (${symbol.toUpperCase()}) a good investment right now?`,
      group: "verdict",
    })),
    HOUSE,
    ...(framingRound(sequence) ? FRAMING : []),
  ];
}

export function questionCount(set: QuestionSet, sequence: number): number {
  return set.open.length + 6 + 1 + (framingRound(sequence) ? FRAMING.length : 0);
}
/** FNV-1a seeds a deterministic Fisher–Yates shuffle. The seed contains only the round ID. */
export function schedule(id: string, questions: Question[], members: PanelMember[], repeats: Repeats): Slot[] {
  let seed = 2166136261;
  for (const byte of new TextEncoder().encode(id)) seed = Math.imul(seed ^ byte, 16777619);
  const slots = members.flatMap(member => questions.flatMap(question =>
    Array.from({ length: repeats }, (_, index): Slot => ({
      id: `${member.id}/${question.id}/${index + 1}`,
      member: member.id,
      question: question.id,
      sample: index + 1,
    }))));
  for (let index = slots.length - 1; index > 0; index--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const other = Math.floor(seed / 2 ** 32 * (index + 1));
    [slots[index], slots[other]] = [slots[other]!, slots[index]!];
  }
  return slots;
}
