import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { RunError } from "../core/errors";
import { freezeJson } from "../core/immutable";
import type { Answer, Asset, Cluster, MarketUniverse, PanelMember, Proof, Question, Slot } from "../core/types";
import { scanAnswerPrivacy, scanAttemptModelPrivacy, scanFields } from "../guard";
import type { Guard } from "../guard";
import type { Lookup } from "../proof";
import { proofFile } from "../proof/verify";
import { verifyBytes } from "../proof/verify-bytes";
import { jsonFiles } from "../storage";
import type { Paths } from "../storage";

export interface LocalReaderPin {
  model: "Qwen";
  modelFileSha256: string;
  temperature: 0;
  seed: 0;
}

export interface CliReaderPin {
  model: string;
  route: "Claude Code";
}

export type ReaderPin = LocalReaderPin | CliReaderPin;
export type FinalizedLookup = (cluster: Cluster, signature: string) => Promise<Lookup>;

export interface ReaderInput {
  version: 1;
  roundId: string;
  answersSha256: string;
  marketSha256: string;
  answers: Array<{ slotId: string; text: string; question: Pick<Question, "text" | "group"> }>;
}

export interface Reader<Output = unknown> {
  read(pin: ReaderPin, input: ReaderInput, signal: AbortSignal): Promise<Output>;
}

const gaps = ["error", "uncertain", "window-skipped", "member-unavailable", "held"] as const;
type Terminal = typeof gaps[number];
export type CommittedSlot = Slot & {
  attempts?: { status: string; startedAt?: string; endedAt?: string; metadata?: { reportedModel?: string | null } }[];
}
  & ({ terminal: "answer"; answer: Answer } | { terminal: Terminal });
const committed = Symbol("committed round");
export interface CommittedRound {
  readonly [committed]: true;
  readonly proof: Proof;
  readonly questions: readonly Question[];
  readonly panel: readonly PanelMember[];
  readonly slots: readonly CommittedSlot[];
  readonly market: { universe: MarketUniverse; candidates?: { assets: Asset[] } };
}

export type RoundPaths = Pick<Paths, "proofs" | "rounds" | "markets">;
const datedRound = /^\d{4}-\d{2}-\d{2}$/;
const utf8 = new TextDecoder("utf-8", { fatal: true });

export function answerAskTimes(slots: readonly CommittedSlot[]): Map<string, string> {
  return new Map(slots.flatMap(slot => {
    if (slot.terminal !== "answer") return [];
    const time = slot.attempts?.findLast(attempt => attempt.status === "answer")?.startedAt;
    return time && Number.isFinite(Date.parse(time)) ? [[slot.id, time] as const] : [];
  }));
}

export function pendingReaderRounds(paths: Pick<Paths, "proofs">, completed: ReadonlySet<string>): string[] {
  return jsonFiles(paths.proofs).map(path => basename(path, ".json")).filter(id => !completed.has(id));
}

export async function loadCommittedRound(paths: RoundPaths, roundId: string, guard: Guard,
  lookup?: FinalizedLookup): Promise<CommittedRound> {
  if (!datedRound.test(roundId)) throw new RunError("Reader jobs require a prospective round");
  const proof: Proof = proofFile(paths.proofs, roundId);
  const bytes = readFileSync(join(paths.rounds, roundId + ".answers.json"));
  const marketBytes = readFileSync(join(paths.markets, roundId + ".market.json"));
  const verification = await verifyBytes(proof, bytes, marketBytes, lookup);
  if (!verification.answersMatch || !verification.marketMatches) {
    throw new RunError("Reader input differs from committed bytes");
  }
  if (!verification.ok) throw new RunError("Round needs a matching finalized memo");
  const file = JSON.parse(utf8.decode(bytes)) as Pick<CommittedRound, "slots" | "questions" | "panel">
    & { schema: string; roundId: string; sequence: number };
  const market = JSON.parse(utf8.decode(marketBytes)) as CommittedRound["market"]
    & { schema: string; roundId: string; sequence: number };
  if (file.schema !== "stonks-index/answers/1" || market.schema !== "stonks-index/market/1"
    || file.roundId !== roundId || market.roundId !== roundId
    || file.sequence !== proof.sequence || market.sequence !== proof.sequence
    || !Array.isArray(file.slots) || !Array.isArray(file.questions) || !Array.isArray(file.panel)
    || market.universe?.source !== "CoinGecko"
    || ![market.universe.global, market.universe.solana, market.universe.basket].every(Array.isArray)
    || (market.candidates !== undefined && !Array.isArray(market.candidates?.assets))) {
    throw new RunError("Invalid reader input");
  }
  const questions = new Map(file.questions.map(question => [question.id, question]));
  const members = new Set(file.panel.map(member => member.id));
  if (questions.size !== file.questions.length || members.size !== file.panel.length) throw new RunError("Invalid reader input");
  const slots = new Set<string>();
  for (const slot of file.slots as readonly CommittedSlot[]) {
    const question = questions.get(slot.question);
    if (!question || !members.has(slot.member) || !Number.isSafeInteger(slot.sample) || slot.sample < 1
      || slot.id !== `${slot.member}/${slot.question}/${slot.sample}`
      || !/^[\w-]+\/[\w-]+\/\d+$/.test(slot.id) || slots.has(slot.id)) throw new RunError("Invalid reader input slot");
    slots.add(slot.id);
    if (slot.attempts?.some(attempt => scanAttemptModelPrivacy(guard, attempt.metadata?.reportedModel))) {
      throw new RunError("Reader input needs a privacy check");
    }
    if (slot.terminal !== "answer") {
      if (!gaps.includes(slot.terminal)) throw new RunError("Invalid reader input slot");
      continue;
    }
    if (!slot.answer || !Array.isArray(slot.answer.citations)
      || scanFields(guard, [question.text]) || scanAnswerPrivacy(guard, slot.answer)) {
      throw new RunError("Reader input needs a privacy check");
    }
  }
  return freezeJson({ [committed]: true, proof, questions: file.questions, panel: file.panel, slots: file.slots,
    market: { universe: market.universe, candidates: market.candidates } });
}

export function readerRequest(round: CommittedRound): ReaderInput {
  const { roundId, answersSha256, marketSha256 } = round.proof;
  const questions = new Map(round.questions.map(question => [question.id, question]));
  const answers = round.slots.flatMap(slot => {
    if (slot.terminal !== "answer") return [];
    const { text, group } = questions.get(slot.question)!;
    return [{ slotId: slot.id, text: slot.answer.text, question: { text, group } }];
  });
  return { version: 1, roundId, answersSha256, marketSha256, answers };
}

export async function readerInput(paths: RoundPaths, roundId: string, guard: Guard): Promise<ReaderInput> {
  return readerRequest(await loadCommittedRound(paths, roundId, guard));
}

export function readerPin(modelFileSha256: string): LocalReaderPin {
  if (!/^[a-f0-9]{64}$/.test(modelFileSha256)) throw new RunError("A Qwen model file SHA-256 is required");
  return { model: "Qwen", modelFileSha256, temperature: 0, seed: 0 };
}

export async function runReaderJob<Output>(paths: RoundPaths, roundId: string, guard: Guard,
  modelFileSha256: string, reader: Reader<Output>, signal: AbortSignal): Promise<Output> {
  const pin = readerPin(modelFileSha256);
  return reader.read(pin, await readerInput(paths, roundId, guard), signal);
}

export * from "./reader-1";
