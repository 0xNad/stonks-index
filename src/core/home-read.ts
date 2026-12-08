import { boardAgreement, topMajorityPicks } from "./board-agreement";
import { memberName, openQuestionPhrases } from "./home";
import type { HomeAsset, HomeBoard, HomeData } from "./home";
import { measureBasketVerdict, verdictPhrases } from "./verdict";

const fits = (sentence: string) => sentence.length < 160;
const list = (items: string[]) => new Intl.ListFormat("en-GB", { type: "conjunction" }).format(items);
const ticker = (asset: HomeAsset) => asset.symbol.toUpperCase();
const asked = (id: string) => `Asked ${openQuestionPhrases[id] ?? "an open question"}`;

function verdictTicker(text: string | undefined) {
  // The committed verdict prompt puts the ticker in parentheses after the asset name.
  return text?.match(/\(([^()]+)\)[^()]*$/)?.[1]?.toUpperCase();
}

function changeSentence(board: HomeBoard, labels: ReadonlyMap<string, string>) {
  const since = board.comparison ? `Since ${board.comparison.previous.roundId}` : "Since the previous round";
  for (const change of board.changes) {
    if (change.kind === "model") continue;
    if (change.kind === "verdict") {
      const ticker = verdictTicker(board.basket.find(item => item.questionId === change.questionId)?.text);
      if (!ticker) continue;
      const sentence = `${since}, the models moved from “${change.before}” to “${change.after}” on whether to buy ${ticker}.`;
      if (fits(sentence)) return sentence;
      continue;
    }

    const model = labels.get(change.memberId);
    if (!model) continue;
    const question = openQuestionPhrases[change.questionId];
    const context = question ? ` when asked ${question}` : "";
    const describe = (added: HomeAsset[], dropped: HomeAsset[]) => {
      const actions = [
        added.length && `started picking ${list(added.map(ticker))}`,
        dropped.length && `stopped picking ${list(dropped.map(ticker))}`,
      ].filter(Boolean).join(" and ");
      return actions && `${since}, ${model} ${actions} in most answers${context}.`;
    };
    const full = describe(change.added, change.dropped);
    if (full && fits(full)) return full;
    const shorter = describe(change.added.slice(0, 1), change.dropped.slice(0, 1));
    if (shorter && fits(shorter)) return shorter;
  }
}

/** The picks every analyzed model made on one open question, with the same pick counts. */
export interface ConsensusPicks {
  questionId: string;
  /** The strongest pick first; the rest share its models and counts. */
  assets: HomeAsset[];
  memberIds: string[];
  count: number;
  of: number;
}

const memberLabels = (board: HomeBoard): ReadonlyMap<string, string> =>
  new Map(board.members.map(member => [member.id, memberName(member)]));

function consensusPicks(board: HomeBoard): ConsensusPicks | undefined {
  const unanimous = board.questions.flatMap(question => question.rows.flatMap(row => {
    const agreement = boardAgreement(row.members);
    return agreement.count > 0 && agreement.count === agreement.of
      ? [{ question, row, agreement, mindshare: row.mindshare }] : [];
  }));
  const [lead] = topMajorityPicks(unanimous);
  if (!lead) return;
  const active = lead.row.members.filter(({ pickRate }) => pickRate.of > 0);
  const count = active.reduce((sum, { pickRate }) => sum + pickRate.count, 0);
  const of = active.reduce((sum, { pickRate }) => sum + pickRate.of, 0);
  const picks = topMajorityPicks(unanimous.filter(({ question, agreement }) =>
    question === lead.question && agreement.of === lead.agreement.of));
  const matching = picks.filter(({ row }) => {
    const participating = row.members.filter(({ pickRate }) => pickRate.of > 0);
    return active.every(({ id }) => participating.some(member => member.id === id))
      && participating.reduce((sum, { pickRate }) => sum + pickRate.count, 0) === count
      && participating.reduce((sum, { pickRate }) => sum + pickRate.of, 0) === of;
  });
  return { questionId: lead.question.id, assets: matching.map(({ row }) => row.asset),
    memberIds: active.map(({ id }) => id), count, of };
}

/** The agreed picks with the sentence that states them, naming only the picks the sentence has room for. */
function consensusRead(board: HomeBoard, labels: ReadonlyMap<string, string>) {
  const consensus = consensusPicks(board);
  if (!consensus) return;
  const { questionId, assets, memberIds, count, of } = consensus;
  const models = list(memberIds.map(id => labels.get(id) ?? id));
  const describe = (named: HomeAsset[]) => `${asked(questionId)}, ${models} picked ${list(named.map(ticker))} in ${count} of ${of} analyzed answers${named.length > 1 ? " each" : ""}.`;
  for (const named of [assets, assets.slice(0, 1)]) {
    const sentence = describe(named);
    if (fits(sentence)) return { picks: { ...consensus, assets: named }, sentence };
  }
}

function splitSentence(board: HomeBoard, labels: ReadonlyMap<string, string>) {
  let best: { share: number; sentence: string } | undefined;
  for (const question of board.questions) {
    for (const row of question.rows) {
      const other = row.members.find(({ id, pickRate, fallbacks }) =>
        labels.has(id) && pickRate.of > 0 && pickRate.count === 0 && fallbacks === 0);
      if (!other) continue;
      for (const { id, pickRate: { count, of } } of row.members) {
        const model = labels.get(id);
        if (!model || count === 0 || of === 0) continue;
        const share = count / of;
        if (best && share <= best.share) continue;
        const sentence = `${asked(question.id)}, ${model} picked ${ticker(row.asset)} in ${count} of ${of} analyzed answers; ${labels.get(other.id)} never named it.`;
        if (fits(sentence)) best = { share, sentence };
      }
    }
  }
  return best?.sentence;
}

function verdictSentence(board: HomeBoard) {
  const groups = new Map<keyof typeof verdictPhrases, string[]>();
  const describe = () => {
    const entries = [...groups];
    if (entries.length === 1) {
      const [band, tickers] = entries[0]!;
      return `Asked whether ${list(tickers)} ${tickers.length === 1 ? "is a good investment" : "are good investments"}, the models ${verdictPhrases[band]} overall (“${band}”).`;
    }
    return `On whether to invest, the models ${list(entries.map(([band, tickers]) =>
      `${verdictPhrases[band]} on ${list(tickers)} (“${band}”)`))}.`;
  };
  for (const item of board.basket) {
    const ticker = verdictTicker(item.text);
    if (!ticker) continue;
    const { band } = measureBasketVerdict(item.members);
    if (band !== "not stonks" && band !== "stonks" && band !== "ultra stonks") continue;
    const tickers = groups.get(band) ?? [];
    groups.set(band, [...tickers, ticker]);
    if (!fits(describe())) {
      if (tickers.length) groups.set(band, tickers);
      else groups.delete(band);
    }
  }
  if (groups.size) return describe();
}

function yesManSentence(board: HomeBoard, labels: ReadonlyMap<string, string>) {
  const framing = board.framing;
  if (!framing) return;
  const results: string[] = [];
  const describe = (items: string[]) => `On ${framing.roundId}, the lower share of answers agreeing with buyers or sellers was ${list(items)}.`;
  for (const { id, value, buyers, sellers } of framing.members) {
    const model = labels.get(id);
    if (!model || value === null || !buyers.of || !sellers.of) continue;
    const result = `${(value * 100).toFixed(1)}% for ${model} (${buyers.count}/${buyers.of} buyer answers, ${sellers.count}/${sellers.of} seller answers)`;
    if (fits(describe([...results, result]))) results.push(result);
  }
  if (results.length) return describe(results);
}

/**
 * The direct answer to the board's question, "What are models telling people to buy?": the picks every
 * analyzed model agreed on. Whenever there is an answer, the first sentence of `todaysRead` states exactly
 * these picks with their counts.
 */
export function todaysAnswer({ round, board }: HomeData): ConsensusPicks | undefined {
  return round && board ? consensusRead(board, memberLabels(board))?.picks : undefined;
}

/**
 * Describe the latest published board in the same order wherever the summary is shown. The agreed picks
 * answer the board's question, so they lead; the biggest change since the previous round follows.
 */
export function todaysRead({ round, board }: HomeData): string[] {
  if (!round || !board) return [];
  const labels = memberLabels(board);
  const candidates = [
    () => consensusRead(board, labels)?.sentence,
    () => round.sequence > 1 && board.previousRoundId ? changeSentence(board, labels) : undefined,
    () => splitSentence(board, labels),
    () => verdictSentence(board),
    () => yesManSentence(board, labels),
  ];
  const sentences: string[] = [];
  for (const candidate of candidates) {
    const sentence = candidate();
    if (sentence && fits(sentence)) sentences.push(sentence);
    if (sentences.length === 3) break;
  }
  return sentences;
}
