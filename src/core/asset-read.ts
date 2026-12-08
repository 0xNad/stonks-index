import type { AssetPageData, AssetMarkState } from "./asset-page";
import { memberName, openQuestionPhrases } from "./home";
import type { HomeData } from "./home";
import { directVerdictResult, measureBasketVerdict, verdictAssetId, verdictPhrases } from "./verdict";
import type { VerdictBand } from "./verdict";
import type { VisibilityAsset, VisibilityRound } from "./visibility";

type ReadAsset = Pick<AssetPageData, "id" | "name" | "symbol" | "history">;

const list = new Intl.ListFormat("en-GB", { type: "conjunction" });
const analyzed = new Set<AssetMarkState>(["pick", "fallback", "not-named", "answered"]);

export function assetVerdictBand(assetId: string, { round, board }: HomeData, visibilityRoundId?: string): VerdictBand {
  if (!round || (visibilityRoundId && round.roundId !== visibilityRoundId)) return null;
  const verdict = board?.basket.find(({ questionId }) => verdictAssetId(questionId) === assetId);
  return verdict ? measureBasketVerdict(verdict.members).band : null;
}

function pickSentence(asset: ReadAsset, round: VisibilityRound, result: VisibilityAsset) {
  const open = new Map(round.questions.filter(({ group }) => group === "open").map(question => [question.id, question.text]));
  const top = result.questions.reduce<VisibilityAsset["questions"][number] | undefined>((best, question) =>
    open.has(question.questionId) && question.picked > (best?.picked ?? 0) ? question : best, undefined);
  if (!top) return;
  const text = open.get(top.questionId);
  const history = asset.history.find(({ roundId }) => roundId === round.roundId)
    ?.questions.find(({ id }) => id === top.questionId);
  if (!text || !history || !round.models.length) return;

  const descriptions: string[] = [];
  for (const { id, label } of round.models) {
    const name = memberName({ id, label });
    const marks = history.members.find(member => member.id === id)?.marks;
    if (!marks) return;
    // Visibility omits model rows with no names. The history supplies the calls behind that zero.
    const model = top.models.find(({ memberId }) => memberId === id);
    const picked = model ? model.picked : 0;
    const count = (state: AssetMarkState) => marks.filter(mark => mark.state === state).length;
    const of = marks.filter(({ state }) => analyzed.has(state)).length;
    if (!Number.isSafeInteger(picked) || picked < 0 || picked > of) return;
    const gaps = [
      [count("held"), "held for a privacy check"],
      [count("no-answer"), "with no answer"],
      [count("unread"), "unread"],
      [count("reading-unavailable"), "with no validated reading"],
    ].flatMap(([total, description]) => total ? [`${total} ${description}`] : []);
    const rate = of ? `picked it in ${picked} of ${of} analyzed ${of === 1 ? "answer" : "answers"}`
      : marks.length ? "had no analyzed answers" : "had no calls";
    descriptions.push(`${name} ${rate}${gaps.length ? ` (${list.format(gaps)})` : ""}`);
  }
  const phrase = openQuestionPhrases[top.questionId];
  return `${phrase ? `Asked ${phrase}` : `On “${text}”`}, ${list.format(descriptions)}.`;
}

/**
 * Describe the asset using the latest published visibility round and its basket verdict. The verdict, when the
 * asset has one, leads: it answers what a holder comes to check. Who picked it follows, then the counts.
 */
export function assetRead(asset: ReadAsset, round: VisibilityRound | undefined, band: VerdictBand): string[] {
  const sentences: string[] = [];
  if (band) {
    sentences.push(`Asked whether ${asset.symbol.toUpperCase()} is a good investment, the models ${verdictPhrases[band]} (“${band}”).`);
  }
  const result = round?.readingReady ? round.assets.find(({ id }) => id === asset.id) : undefined;
  if (round && result) {
    const { named, picked } = result;
    if (round.openAnswers > 0) {
      const picks = pickSentence(asset, round, result);
      if (picks) sentences.push(picks);
      if (named === 0) {
        sentences.push(`No model named ${asset.name} in this round's analyzed open answers.`);
      } else if (Number.isSafeInteger(named) && Number.isSafeInteger(picked)) {
        sentences.push(`In open questions, the models named ${asset.name} in ${named} ${named === 1 ? "answer" : "answers"} and picked it in ${picked}.`);
      }
    }
    const verdict = directVerdictResult(result, round.questions);
    if (verdict?.analyzedAnswers) {
      const { named, picked, analyzedAnswers } = verdict;
      sentences.push(`When asked about ${asset.name} directly, the models named it in ${named} of ${analyzedAnswers} analyzed ${analyzedAnswers === 1 ? "answer" : "answers"} and picked it in ${picked}.`);
    }
  }
  return sentences;
}
