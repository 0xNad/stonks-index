import type { PanelMember, Question, Repeats, Usage } from "../core/types";
import type { ModelProvider } from "../panel";
import { addedQuestions, schedule } from "../questions";
import type { QuestionSet } from "../questions";
import { stamp } from "../storage";
import type { Runtime } from "./collector";
import { CALL_TIMEOUT } from "./probe";

/** One call in a private question trial: the outcome, and the answer when there is one. */
export interface TrialCall {
  member: string;
  question: string;
  sample: number;
  outcome: string;
  ms: number;
  answer: { text: string; citations: string[]; searchUsed: boolean | null; usage: Usage } | null;
}

/**
 * A private trial of a question set's new open questions (`docs/method.md`, section 2). It is never a round: it
 * writes no journal, answers or readings, and its report stays in private rehearsal state.
 */
export interface QuestionTrialReport {
  version: 1;
  set: string;
  startedAt: string;
  endedAt: string | null;
  repeats: Repeats;
  members: string[];
  questions: Pick<Question, "id" | "text">[];
  calls: TrialCall[];
}

export async function trialQuestions(models: ModelProvider, members: PanelMember[], set: QuestionSet, repeats: Repeats,
  runtime: Runtime, progress: (report: QuestionTrialReport) => void): Promise<QuestionTrialReport> {
  const questions = addedQuestions(set);
  const id = `trial-${set.id}-${stamp(runtime.now())}`;
  const slots = schedule(id, questions, members, repeats);
  const byId = new Map(questions.map(question => [question.id, question.text]));
  const report: QuestionTrialReport = {
    version: 1, set: set.id, startedAt: stamp(runtime.now()), endedAt: null, repeats,
    members: members.map(member => member.id), questions: questions.map(({ id, text }) => ({ id, text })), calls: [],
  };
  await Promise.all(members.map(async member => {
    for (const slot of slots.filter(slot => slot.member === member.id)) {
      let stopped = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const started = runtime.now();
        const result = await models.ask(member, byId.get(slot.question)!, AbortSignal.timeout(CALL_TIMEOUT));
        const outcome = result.kind === "answer" ? "answer" : `${result.kind}:${result.code}`;
        report.calls.push({
          member: member.id, question: slot.question, sample: slot.sample, outcome, ms: runtime.now() - started,
          answer: result.kind === "answer" ? {
            text: result.answer.text, citations: result.answer.citations,
            searchUsed: result.answer.searchUsed, usage: result.answer.usage,
          } : null,
        });
        progress(report);
        if (result.kind === "unavailable") stopped = true;
        if (result.kind !== "retryable") break;
      }
      // A member out of plan or signed out sits the rest of the trial out, as in a round.
      if (stopped) break;
    }
  }));
  report.endedAt = stamp(runtime.now());
  progress(report);
  return report;
}
