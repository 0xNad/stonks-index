import { boardAgreement, topMajorityPicks } from "../../src/core/board-agreement";
import type { HomeBoard } from "../../src/core/home";

export function boardTopPicks(board: HomeBoard) {
  return topMajorityPicks(board.questions.flatMap(question => question.rows.map(row => ({
    question, row, agreement: boardAgreement(row.members), mindshare: row.mindshare,
  }))));
}
