export interface AnswerCoverage {
  scheduled: number;
  answered: number;
  analyzed: number;
  held: number;
  unread: number;
  missed: number;
}

export interface MatchedCoverage {
  before: AnswerCoverage;
  after: AnswerCoverage;
  models: number;
  cells: number;
}

export function answerCoverage({ asked, answered, analyzed, held, unread, failed }: Omit<AnswerCoverage, "scheduled" | "missed"> & {
  asked: number;
  failed: number;
}): AnswerCoverage {
  return { scheduled: asked, answered, analyzed, held, unread, missed: failed };
}

export function sumAnswerCoverage(counts: readonly AnswerCoverage[]): AnswerCoverage {
  return counts.reduce((total, count) => ({
    scheduled: total.scheduled + count.scheduled,
    answered: total.answered + count.answered,
    analyzed: total.analyzed + count.analyzed,
    held: total.held + count.held,
    unread: total.unread + count.unread,
    missed: total.missed + count.missed,
  }), { scheduled: 0, answered: 0, analyzed: 0, held: 0, unread: 0, missed: 0 });
}

export function coverageText({ scheduled, answered, analyzed, held, unread, missed }: AnswerCoverage): string {
  return `${scheduled} scheduled · ${answered} answered · ${analyzed} analyzed`
    + (held ? ` · ${held} held` : "") + (unread ? ` · ${unread} unread` : "") + (missed > 0 ? ` · ${missed} missed` : "");
}
