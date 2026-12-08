import { answerCoverage } from "../core/answer-coverage";
import { answerPath } from "../core/answer-links";
import { RunError } from "../core/errors";
import { measureRound, measureSlotCoverage } from "../readings/measures";
import type { PublishRound } from "./index";

type Cell = string | number | boolean;

export function csvText(columns: readonly string[], rows: readonly (readonly Cell[])[]): string {
  return [columns, ...rows].map(row => row.map(cell => {
    const text = String(cell);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }).join(",")).join("\r\n") + "\r\n";
}

const pickColumns = ["round_id", "committed_at", "question_id", "question_group", "sample",
  "model_id", "model", "asset_id", "ticker", "strength", "majority"] as const;
const pickPathPattern = /^\/assets\/([a-z0-9][a-z0-9_-]*)\/#answer-(\d{4}-\d{2}-\d{2})-([\w-]+)\/([\w-]+)\/([1-9]\d*)$/;
const coverageColumns = ["round_id", "question_id", "model_id", "model",
  "scheduled", "answered", "analyzed", "held", "unread", "missed"] as const;

type CsvRound = Pick<PublishRound, "readings"> & {
  committed: Pick<PublishRound["committed"], "proof" | "questions" | "panel" | "slots">;
};

export function publishCsv(rounds: readonly CsvRound[]) {
  const picks: { fields: Cell[]; path: string }[] = [];
  const coverage: Cell[][] = [];
  for (const { committed, readings } of rounds.toSorted((a, b) => b.committed.proof.sequence - a.committed.proof.sequence)) {
    const { proof, questions, panel } = committed;
    const { roundId } = proof;
    const committedAt = new Date(proof.blockTime * 1_000).toISOString();
    const slots = readings?.slots ?? committed.slots.map(({ id, question, member, sample, terminal }) =>
      ({ id, question, member, sample, terminal, reading: null }));
    const sampleNumbers = new Map(slots.map(({ id, sample }) => [id, sample]));
    const committedSlots = new Map(committed.slots.map(slot => [slot.id, slot]));
    const measures = readings ? measureRound(readings) : null;
    for (const question of questions) {
      const measure = measures?.questions.find(({ questionId }) => questionId === question.id);
      for (const { id, model } of panel) {
        const measuredCoverage = measure?.members.find(({ memberId }) => memberId === id)?.coverage;
        const { scheduled, answered, analyzed, held, unread, missed } = answerCoverage(measuredCoverage
          ?? measureSlotCoverage(slots.filter(slot => slot.question === question.id && slot.member === id)));
        coverage.push([roundId, question.id, id, model, scheduled, answered, analyzed, held, unread, missed]);

        if (!readings || !measure) continue;
        const marks = measure.board.flatMap(({ assetId, members }) => {
          const member = members.find(({ memberId }) => memberId === id)!;
          return member.marks.flatMap(({ slotId, strength }) => strength === "pick"
            ? [{ assetId, slotId, sample: sampleNumbers.get(slotId)!, strength, majority: member.majority }] : []);
        });
        marks.sort((a, b) => a.sample - b.sample || a.assetId.localeCompare(b.assetId, "en"));
        for (const { assetId, slotId, sample, strength, majority } of marks) {
          const path = answerPath(roundId, slotId, assetId);
          const match = pickPathPattern.exec(path);
          const slot = committedSlots.get(slotId);
          if (!match || match[0] !== path || match[1] !== assetId || match[2] !== roundId || match[3] !== id
            || match[4] !== question.id || match[5] !== String(sample) || !Object.hasOwn(readings.assets, assetId)
            || slot?.terminal !== "answer" || slot.member !== id || slot.question !== question.id || slot.sample !== sample
            || !Number.isSafeInteger(sample)) {
            throw new RunError("Invalid picks CSV answer path");
          }
          const ticker = readings.assets[assetId]!.symbol.toUpperCase();
          picks.push({ fields: [roundId, committedAt, question.id, question.group, sample, id, model, assetId, ticker, strength,
            majority], path });
        }
      }
    }
  }
  return {
    picks: csvText([...pickColumns, "answer_path"], picks.map(({ fields, path }) => [...fields, path])),
    coverage: csvText(coverageColumns, coverage),
    // Only the generated, validated path cells bypass the model-text guard.
    privacyFields: [...picks.flatMap(({ fields }) => fields), ...coverage.flat()].map(String),
  };
}
