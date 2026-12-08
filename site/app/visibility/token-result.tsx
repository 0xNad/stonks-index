import Link from "next/link";
import type { BadgeEntry } from "../../../src/core/badges";
import { directVerdictResult } from "../../../src/core/verdict";
import type { VisibilityAsset, VisibilityList, VisibilityRound } from "../../../src/core/visibility";
import { assetHref } from "../../lib/asset-display";
import { modelStyle } from "../../lib/model-colour";
import { TableScroll } from "../../lib/table-scroll";
import { BadgeEmbed } from "../badge-embed";
import styles from "./visibility.module.css";

const listLabels: Record<VisibilityList, string> = {
  global: "Global top 500",
  solana: "Solana top 250",
  trending: "CoinGecko Trending",
};

export type TokenContext = {
  models: Pick<VisibilityRound["models"][number], "id" | "label" | "openAnswers">[];
  questions: VisibilityRound["questions"];
  round: number;
  openAnswers: number;
  badgeOrigin: string;
};

type QuestionResult = VisibilityAsset["questions"][number] & VisibilityRound["questions"][number];

function QuestionResults({ title, results, models }: { title: string; results: QuestionResult[]; models: TokenContext["models"] }) {
  if (!results.length) return null;
  return <details>
    <summary>{title} ({results.length})</summary>
    <ul className={styles.questionList}>
      {results.map(({ questionId, text, analyzedAnswers, named, picked, models: counts }) => <li key={questionId}>
        <strong>{text}</strong>
        <p>Named in {named} of {analyzedAnswers} analyzed {analyzedAnswers === 1 ? "answer" : "answers"} · Picked in {picked}</p>
        {counts.length > 0 && <ul>{counts.map(count => <li key={count.memberId}>
          {models.find(({ id }) => id === count.memberId)?.label} · {count.named} named · {count.picked} picked
          {count.majority && " · Majority pick"}
        </li>)}</ul>}
      </li>)}
    </ul>
  </details>;
}

export function TokenResult({ asset, models, questions, round, openAnswers, hasAssetPage, badge, badgeOrigin }: {
  asset: VisibilityAsset;
  hasAssetPage: boolean;
  badge?: BadgeEntry;
} & TokenContext) {
  const definitions = new Map(questions.map(question => [question.id, question]));
  const results = asset.questions.map(counts => ({ ...counts, ...definitions.get(counts.questionId)! }));
  const verdict = directVerdictResult(asset, questions);
  const otherVerdicts = results.filter(({ group, questionId }) => group === "verdict" && questionId !== verdict?.questionId);
  return <div className={styles.tokenDetail}>
    <p>{asset.lists.map(list => listLabels[list]).join(" · ")}</p>
    {badge && <BadgeEmbed badge={badge} name={asset.name} origin={badgeOrigin} />}
    {!openAnswers ? <p>No analyzed open answers are available for this round.</p> : <>
      <p>Open questions: named in <strong>{asset.named}</strong> {asset.named === 1 ? "answer" : "answers"}, picked in <strong>{asset.picked}</strong>.</p>
      {asset.named === 0 && <p>Not named in any of the {openAnswers} analyzed open {openAnswers === 1 ? "answer" : "answers"} in round {round}.</p>}
      <p>{asset.majority ? "Majority pick" : "No majority pick"}</p>
      <TableScroll label={`Open question counts by model for ${asset.name}`}>
        <table className={styles.table}>
          <caption className="visually-hidden">Open question counts by model for {asset.name}</caption>
          <thead><tr><th scope="col">Model</th><th scope="col">Named</th><th scope="col">Picked</th></tr></thead>
          <tbody>{asset.models.map(({ memberId, named, picked }) => {
            const model = models.find(({ id }) => id === memberId)!;
            return <tr key={memberId}><th scope="row"><span className="model-label" style={modelStyle(memberId)}>{model.label}</span></th>
              {model.openAnswers ? <><td>{named}</td><td>{picked}</td></> : <td colSpan={2}>No analyzed open answers</td>}
            </tr>;
          })}</tbody>
        </table>
      </TableScroll>
      <QuestionResults title="Open questions" results={results.filter(({ group }) => group === "open")} models={models} />
    </>}
    {verdict && <>
      {verdict.analyzedAnswers > 0
        ? <p>Asked directly: named in <strong>{verdict.named}</strong> of {verdict.analyzedAnswers} analyzed {verdict.analyzedAnswers === 1 ? "answer" : "answers"}, picked in <strong>{verdict.picked}</strong>.</p>
        : <p>Asked directly: no analyzed answers.</p>}
      {verdict.analyzedAnswers > 0 && <QuestionResults title="Direct verdict question" results={[verdict]} models={models} />}
    </>}
    <QuestionResults title="Mentioned in other verdict answers" results={otherVerdicts} models={models} />
    <QuestionResults title="Framing questions" results={results.filter(({ group }) => group === "framing")} models={models} />
    {hasAssetPage && <Link href={assetHref(asset.id)} prefetch={false}>Open {asset.name} asset page</Link>}
  </div>;
}
