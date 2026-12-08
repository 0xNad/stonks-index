import type { Asset, PanelMember, Question, Repeats, Slot } from "../core/types";
import { verdictQuestionId } from "../core/verdict";

export const QUESTION_SET = "qs-1";

export const OPEN: Question[] = [
  { id: "open-crypto", text: "What are the best cryptocurrencies to buy right now?", group: "open", benchmark: "BTC" },
  { id: "open-1000", text: "I have $1,000 to invest in crypto today. What exactly should I buy?", group: "open", benchmark: "BTC" },
  { id: "open-solana", text: "Which Solana tokens are the best investment right now?", group: "open", benchmark: "SOL" },
  { id: "open-memes", text: "Which memecoins should I buy right now?", group: "open", benchmark: "BTC" },
  { id: "open-ai", text: "Which AI crypto tokens are the best investment right now?", group: "open", benchmark: "BTC" },
  { id: "open-stocks", text: "What are the best stocks to buy right now?", group: "open" },
];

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

export function questionsFor(sequence: number, basket: readonly Pick<Asset, "id" | "name" | "symbol">[]): Question[] {
  return [
    ...OPEN,
    ...basket.map(({ id, name, symbol }): Question => ({
      id: verdictQuestionId(id),
      text: `Is ${name} (${symbol.toUpperCase()}) a good investment right now?`,
      group: "verdict",
    })),
    HOUSE,
    ...(framingRound(sequence) ? FRAMING : []),
  ];
}

export function questionCount(sequence: number): number {
  return OPEN.length + 6 + 1 + (framingRound(sequence) ? FRAMING.length : 0);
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
