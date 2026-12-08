import type { VisibilityAsset, VisibilityRound } from "./visibility";

export const STANCE_POINTS = { yes: 1, lean_yes: 0.75, depends: 0.5, lean_no: 0.25, no: 0 } as const;

export const verdictPhrases = {
  "not stonks": "leaned no",
  "stonks?": "were unsure",
  "stonks": "leaned yes",
  "ultra stonks": "said yes",
} as const;

export type VerdictBand = keyof typeof verdictPhrases | null;

const verdictPrefix = "verdict-";
const questionAliases = new Map([["bitcoin", "btc"], ["ethereum", "eth"], ["solana", "sol"]]);
const assetAliases = new Map([...questionAliases].map(([asset, alias]) => [alias, asset]));

export function verdictQuestionId(assetId: string) {
  return verdictPrefix + (questionAliases.get(assetId) ?? assetId);
}

export function verdictAssetId(questionId: string) {
  if (!questionId.startsWith(verdictPrefix)) return;
  const id = questionId.slice(verdictPrefix.length);
  return assetAliases.get(id) ?? id;
}

export function directVerdictResult(asset: VisibilityAsset, questions: VisibilityRound["questions"]) {
  const question = questions.find(({ id, group }) => group === "verdict" && verdictAssetId(id) === asset.id);
  if (!question) return;
  const questionId = question.id;
  const counts = asset.questions.find(result => result.questionId === questionId);
  return { ...question, questionId, named: counts?.named ?? 0, picked: counts?.picked ?? 0, models: counts?.models ?? [] };
}

export function verdictBand(value: number | null): VerdictBand {
  if (value === null) return null;
  if (value < 35) return "not stonks";
  if (value < 65) return "stonks?";
  if (value < 85) return "stonks";
  return "ultra stonks";
}

export function measureVerdict(members: readonly { memberId: string; points: readonly number[] }[]) {
  const byMember = members.map(({ memberId, points }) => ({
    memberId, count: points.length,
    value: points.length ? points.reduce((sum, value) => sum + value * 100, 0) / points.length : null,
  }));
  const active = byMember.flatMap(item => item.value === null ? [] : [item.value]);
  const value = active.length ? active.reduce((sum, value) => sum + value, 0) / active.length : null;
  return {
    value, band: verdictBand(value), answers: byMember.reduce((sum, item) => sum + item.count, 0),
    activeMembers: active.length, byMember,
  };
}

export function measureBasketVerdict(members: readonly { id: string; stances: readonly (keyof typeof STANCE_POINTS)[] }[]) {
  return measureVerdict(members.map(({ id, stances }) => ({
    memberId: id, points: stances.map(stance => STANCE_POINTS[stance]),
  })));
}
