import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Answer, PanelMember, Proof, Question, Slot } from "../../src/core/types";
import { parseProof } from "../../src/proof/verify-bytes";
import { siteDataDirectory } from "../lib/build-data";
import type { HouseRound } from "../lib/house-data";
import { proofFiles } from "../lib/proof-files";

function readRegularFile(path: string) {
  if (!lstatSync(path).isFile()) throw new Error("Expected a regular public round file");
  return readFileSync(path);
}

function readRoundFile(proof: Proof, bytes: Buffer) {
  if (Bun.SHA256.hash(bytes, "hex") !== proof.answersSha256) return null;
  const file = JSON.parse(bytes.toString("utf8")) as {
    schema?: string;
    roundId?: string;
    sequence?: number;
    plan?: { repeats?: number };
    questions?: Pick<Question, "id" | "text" | "group">[];
    panel?: Pick<PanelMember, "id" | "label" | "model">[];
    slots?: Array<Slot & { terminal?: string; answer?: Answer }>;
  } | null;
  if (file?.schema !== "stonks-index/answers/1" || file.roundId !== proof.roundId
    || file.sequence !== proof.sequence || !Array.isArray(file.slots)) return null;
  return { ...file, slots: file.slots };
}

function houseRound(proof: Proof, file: NonNullable<ReturnType<typeof readRoundFile>>): HouseRound {
  const repeats = file.plan?.repeats;
  const slots = file.slots.filter(slot => slot.question === "house-stonks").map(slot => ({
    id: slot.id,
    member: slot.member,
    sample: slot.sample,
    answer: slot.terminal === "answer" && slot.answer
      ? { model: slot.answer.model, text: slot.answer.text } : null,
    held: slot.terminal === "held",
  }));
  slots.sort((a, b) => a.member.localeCompare(b.member) || a.sample - b.sample);
  return {
    roundId: proof.roundId, sequence: proof.sequence, repeats: repeats === 2 || repeats === 3 ? repeats : null, slots,
  };
}

function openSlots(file: NonNullable<ReturnType<typeof readRoundFile>>) {
  const prompts = new Map(file.questions?.filter(({ group }) => group === "open").map(({ id, text }) => [id, text]));
  const panel = new Map(file.panel?.map(model => [model.id, model]));
  return file.slots.flatMap(({ id, member, question, sample, terminal, answer }) => {
    const prompt = prompts.get(question);
    if (prompt === undefined) return [];
    const model = panel.get(member);
    return [{ id, member, label: model?.label ?? member, sample, prompt, held: terminal === "held",
      answer: terminal === "answer" && answer
        ? { pinnedModel: model?.model ?? answer.model, reportedModel: answer.reportedModel ?? null, text: answer.text }
        : null }];
  });
}

export function prepareProofs(dataDirectory: string, siteDirectory: string): number {
  const inputProofs = join(dataDirectory, "proofs");
  const names = existsSync(inputProofs) ? readdirSync(inputProofs) : [];
  const rounds = names.filter(name => /^\d{4}-\d{2}-\d{2}\.json$/.test(name)).map(name => {
    const roundId = name.slice(0, -5);
    const files = proofFiles(roundId);
    const receipt = readRegularFile(join(dataDirectory, files.proof));
    const proof = parseProof(receipt.toString("utf8"), roundId);
    // The receipt schema is public. Unexpected fields must not be copied into the export.
    if (Object.keys(proof).length !== 10) throw new Error("Unexpected fields in public proof receipt");
    const answers = readRegularFile(join(dataDirectory, files.answers));
    return { files, proof, receipt, answers };
  });
  rounds.sort((a, b) => b.proof.sequence - a.proof.sequence || b.proof.roundId.localeCompare(a.proof.roundId));
  const verified = rounds.flatMap(({ proof, answers }) => {
    const file = readRoundFile(proof, answers);
    return file ? [{ proof, file }] : [];
  });
  const house = verified.map(({ proof, file }) => houseRound(proof, file));

  const publicDirectory = join(siteDirectory, "public", "proof-files");
  const generated = join(siteDirectory, ".generated");
  rmSync(publicDirectory, { recursive: true, force: true });
  for (const { files, receipt, answers } of rounds) {
    const proofPath = join(publicDirectory, files.proof);
    const answersPath = join(publicDirectory, files.answers);
    mkdirSync(dirname(proofPath), { recursive: true });
    mkdirSync(dirname(answersPath), { recursive: true });
    writeFileSync(proofPath, receipt);
    writeFileSync(answersPath, answers);
  }
  mkdirSync(generated, { recursive: true });
  writeFileSync(join(generated, "proofs.json"), JSON.stringify(rounds.map(({ proof }) => proof)) + "\n");
  writeFileSync(join(generated, "house.json"), JSON.stringify(house) + "\n");
  writeFileSync(join(generated, "proof-slots.json"), JSON.stringify(Object.fromEntries(verified.map(({ proof, file }) =>
    [proof.roundId, openSlots(file)]))) + "\n");
  return rounds.length;
}

if (import.meta.main) {
  const siteDirectory = resolve(import.meta.dir, "..");
  const count = prepareProofs(siteDataDirectory(), siteDirectory);
  console.log(`Prepared ${count} public round receipts`);
}
