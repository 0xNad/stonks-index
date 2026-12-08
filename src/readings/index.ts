import { RunError } from "../core/errors";
import { freezeJson } from "../core/immutable";
import type { Asset, PanelMember, ProofIdentity, Question, Slot } from "../core/types";
import { indexReaderReplies, readAnswer, readerPin, readerRequest, READER_VERSION } from "../reader";
import type { AnswerReading, CliReaderPin, CommittedRound, CommittedSlot, NamedAsset, Reader, ReaderReply, UnreadReason } from "../reader";
import { isHouseAsset, isHouseName, isHouseQuestion, snapshotAssets, snapshotRegistry } from "./registry";
import type { MarketRegistry, RegistryMatch } from "./registry";

export { snapshotRegistry } from "./registry";
export type { MarketRegistry, RegistryMatch } from "./registry";
export { measureRound } from "./measures";

export interface ResolvedName extends NamedAsset {
  resolution: RegistryMatch | null;
  house: boolean;
}

export interface SlotReading extends Slot {
  terminal: CommittedSlot["terminal"];
  reading: (Omit<AnswerReading, "names"> & { names: ResolvedName[] }) | null;
  unread?: UnreadReason;
}

export function unreadByMember(slots: readonly SlotReading[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const { member, unread } of slots) {
    if (unread) counts.set(member, (counts.get(member) ?? 0) + 1);
  }
  return counts;
}

const derived = Symbol("round readings");
export interface RoundReadings {
  readonly [derived]: true;
  readonly version: typeof READER_VERSION;
  readonly modelFileSha256: string | null;
  readonly readerModel?: CliReaderPin;
  readonly identity: ProofIdentity;
  readonly questions: readonly Question[];
  readonly houseQuestionIds: readonly string[];
  readonly panel: readonly PanelMember[];
  readonly slots: readonly SlotReading[];
  readonly assets: Readonly<Record<string, Asset>>;
}

/** Build derived data without a market refresh or any modification of the committed files. */
export async function readRound(round: CommittedRound, reader: Reader, model: string | CliReaderPin, signal: AbortSignal,
  registry: MarketRegistry = snapshotRegistry): Promise<RoundReadings> {
  const input = freezeJson(readerRequest(round));
  const pin = typeof model === "string" ? readerPin(model) : model;
  const provenance = "modelFileSha256" in pin ? { modelFileSha256: pin.modelFileSha256 }
    : { modelFileSha256: null, readerModel: { ...pin } };
  signal.throwIfAborted();
  const raw = await reader.read(pin, input, signal);
  signal.throwIfAborted();
  const replies = indexReaderReplies(raw, input);
  const snapshot = snapshotAssets(round.market);
  const houseQuestionIds = round.questions.filter(question => isHouseQuestion(question, snapshot)).map(question => question.id);
  const assets = new Map<string, Asset>();
  const questions = new Map(round.questions.map(question => [question.id, question]));
  const slots = round.slots.map(({ id, member, question, sample, ...slot }): SlotReading => {
    const ref = { id, member, question, sample, terminal: slot.terminal };
    if (slot.terminal !== "answer") return { ...ref, reading: null };
    const reply = replies.get(id)!;
    if ("unread" in reply) return { ...ref, reading: null, unread: reply.unread };
    const reading = readAnswer(reply.output, slot.answer, questions.get(question)!.group);
    const names = reading.names.map((name): ResolvedName => {
      const resolution = registry.lookup(snapshot, { name: name.name, symbol: name.symbol, contract: name.contract }, question);
      const asset = resolution && snapshot.get(resolution.assetId);
      if (resolution && !asset) throw new RunError("Registry returned a name absent from the committed snapshot");
      const house = isHouseName(name) || (!!asset && isHouseAsset(asset));
      if (asset && !house) assets.set(asset.id, asset);
      return { ...name, resolution, house };
    });
    return { ...ref, reading: { ...reading, names } };
  });
  const { roundId, sequence, answersSha256, marketSha256 } = round.proof;
  return freezeJson({ [derived]: true, version: READER_VERSION, ...provenance, identity: { roundId, sequence, answersSha256, marketSha256 },
    questions: round.questions, houseQuestionIds,
    panel: round.panel, slots, assets: Object.fromEntries(assets) });
}

/** Rebuild the saved replies so replay uses the same evidence and registry checks as a fresh read. */
export function replayReadings(slots: readonly SlotReading[]): Reader<ReaderReply[]> {
  return {
    async read() {
      return slots.flatMap(({ id, reading, unread }): ReaderReply[] => {
        if (unread !== undefined) return [{ slotId: id, unread }];
        if (!reading) return [];
        const { type, stance, names } = reading;
        return [{ slotId: id, output: {
          names: names.map(({ name, symbol, contract, quote, strength }) => ({ name, symbol, contract, quote, strength })),
          unnamed: names.length ? null : type, stance,
        } }];
      });
    },
  };
}
