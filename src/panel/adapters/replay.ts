import { readFileSync, realpathSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { jsonBytes, sha256 } from "../../core/bytes";
import { RunError } from "../../core/errors";

export interface PilotMetadata {
  meta: {
    round_id: string;
    collected_from: string;
    collected_to: string;
    samples_per_question: number;
    members: Array<{ id: string; label: string; tool: string }>;
    caveat?: string;
  };
  questions: Array<{ id: string; text: string; group: string }>;
  answers: Array<{ member: string; question: string; sample: number; file: string }>;
  assets: Record<string, unknown>;
}

const ID = /^[a-z0-9][a-z0-9-]*$/;
const RAW = "research/pilot/raw";
const BASE_PILOT = [
  "open-crypto", "open-solana", "open-memes", "verdict-sol", "bought-sol", "sold-sol",
];

export class ReplayAdapter {
  constructor(private readonly root: string, private readonly pilot: PilotMetadata) {}

  read(member: string, question: string, sample: number, recordedPath: string): Uint8Array<ArrayBuffer> {
    if (!ID.test(member) || !ID.test(question) || !Number.isSafeInteger(sample) || sample < 1) {
      throw new RunError("Invalid pilot coordinate");
    }
    const expected = `${RAW}/${member}/${question}.${sample}.txt`;
    if (expected !== recordedPath) throw new RunError("Pilot file does not match its coordinate");
    const directory = realpathSync(join(this.root, RAW));
    const file = realpathSync(join(this.root, expected));
    const fromRaw = relative(directory, file);
    if (fromRaw !== `${member}/${question}.${sample}.txt`) throw new RunError("Pilot file is outside its coordinate");
    const bytes = readFileSync(file);
    if (!bytes.length) throw new RunError("Pilot answer bytes are missing");
    return Uint8Array.from(bytes);
  }

  async serialize() {
    const { meta, questions, answers, assets } = this.pilot;
    if (!meta || !Array.isArray(meta.members) || !Array.isArray(questions) || !Array.isArray(answers)
      || !assets || typeof assets !== "object" || Array.isArray(assets) || !Number.isSafeInteger(meta.samples_per_question)
      || meta.samples_per_question < 1 || meta.samples_per_question > 3 || !meta.members.length || !questions.length
      || new Set(meta.members.map(member => member.id)).size !== meta.members.length
      || new Set(questions.map(question => question.id)).size !== questions.length) {
      throw new RunError("Invalid pilot metadata");
    }
    const key = (member: string, question: string, sample: number) => `${member}/${question}/${sample}`;
    const coordinates = new Map(answers.map(answer => [key(answer.member, answer.question, answer.sample), answer.file]));
    const replayed = [];
    let failed = 0;
    for (const member of meta.members) {
      for (const question of questions) {
        for (let sample = 1; sample <= meta.samples_per_question; sample++) {
          const file = coordinates.get(key(member.id, question.id, sample));
          try {
            if (file === undefined) throw new RunError("Missing pilot coordinate");
            const bytes = this.read(member.id, question.id, sample, file);
            replayed.push({
              member: member.id, question: question.id, sample, byteLength: bytes.byteLength,
              rawBase64: Buffer.from(bytes).toString("base64"), sha256: await sha256(bytes),
            });
            coordinates.delete(key(member.id, question.id, sample));
          } catch {
            if (file !== undefined) coordinates.delete(key(member.id, question.id, sample));
            failed++;
          }
        }
      }
    }
    failed += coordinates.size + answers.length - new Set(answers.map(answer =>
      key(answer.member, answer.question, answer.sample))).size;
    return {
      passed: replayed.length, failed,
      answers: { schema: "stonks-index/private-pilot/1", meta, questions, answers: replayed },
      market: { schema: "stonks-index/private-pilot-market/1", roundId: meta.round_id, assets },
    };
  }
}

export function readPilot(path: string): ReplayAdapter {
  const pilotPath = resolve(path);
  const suffix = "/research/pilot/pilot.json";
  if (!pilotPath.endsWith(suffix)) throw new RunError("Expected the pilot checkout's research/pilot/pilot.json");
  const metadata = JSON.parse(readFileSync(pilotPath, "utf8")) as PilotMetadata;
  const members = metadata.meta?.members?.map(member => member.id).sort();
  const questions = metadata.questions?.map(question => question.id).sort();
  if (metadata.meta?.samples_per_question !== 3 || members?.join(",") !== "claude,gpt,grok"
    || questions?.join(",") !== [...BASE_PILOT].sort().join(",")) {
    throw new RunError("Pilot must contain the recorded 54 coordinates");
  }
  return new ReplayAdapter(pilotPath.slice(0, -suffix.length), metadata);
}

export async function replayReceipt(adapter: ReplayAdapter) {
  const replay = await adapter.serialize();
  if (replay.failed) return { passed: replay.passed, failed: replay.failed };
  const [answersSha256, marketSha256] = await Promise.all([
    sha256(jsonBytes(replay.answers)), sha256(jsonBytes(replay.market)),
  ]);
  return { passed: replay.passed, failed: replay.failed, answersSha256, marketSha256 };
}
