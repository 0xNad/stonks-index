import { boardAgreement } from "./board-agreement";
import { homeQuestionLabels, memberName } from "./home";
import type { HomeAsset, HomeBoard, HomeSignal } from "./home";

export interface QuestionLeader {
  asset: HomeAsset;
  /** Analyzed answers that picked the asset, out of the question's analyzed answers. */
  picks: number;
  of: number;
  /** Models with a majority pick, out of models with analyzed answers. */
  models: { count: number; of: number };
  trend: HomeSignal["kind"] | null;
}

export interface QuestionLeaders {
  id: string;
  label: string;
  text: string;
  analyzed: number;
  leaders: QuestionLeader[];
  /** Picked assets beyond the leaders, shown on the full board. */
  more: number;
  /** When nothing named resolved to a priced asset: the names the answers gave, most named first. */
  unresolved: { name: string; answers: number }[];
}

/**
 * The first picks of each open question, in the board's own order, for the summary at the top of the board.
 * The full board keeps every row, mark and count.
 */
export function questionLeaders(board: HomeBoard, limit = 3): QuestionLeaders[] {
  return board.questions.map(question => {
    const picked = question.rows.filter(({ picks }) => picks > 0);
    const of = question.coverage.analyzed;
    return {
      id: question.id,
      label: homeQuestionLabels[question.id] ?? question.text,
      text: question.text,
      analyzed: of,
      leaders: picked.slice(0, limit).map(({ asset, picks, members, trend }) => {
        const { count, of: active } = boardAgreement(members);
        return { asset, picks, of, models: { count, of: active }, trend };
      }),
      more: Math.max(0, picked.length - limit),
      unresolved: picked.length ? [] : question.unresolved.slice(0, limit),
    };
  });
}

export interface PanelPresence {
  /** Members with analyzed open answers. */
  answering: string[];
  /** Members with no open answer at all in the round. */
  missed: string[];
  /** Members whose open answers were all held or unread, so none could be analyzed. */
  unanalyzed: string[];
}

/** Who answered the round's open questions, by lab name, keeping a missed call apart from an unanalyzed answer. */
export function panelPresence(board: HomeBoard): PanelPresence {
  const presence: PanelPresence = { answering: [], missed: [], unanalyzed: [] };
  for (const member of board.members) {
    const coverage = board.questions.flatMap(({ members }) => members.filter(({ id }) => id === member.id))
      .map(entry => entry.coverage);
    const group = coverage.some(({ analyzed }) => analyzed > 0) ? presence.answering
      : coverage.some(({ answered }) => answered > 0) ? presence.unanalyzed : presence.missed;
    group.push(memberName(member));
  }
  return presence;
}
