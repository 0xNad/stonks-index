import { attentionLabels } from "../../../src/core/attention";
import type { Attention } from "../../../src/core/attention";
import { comparisonText } from "../../../src/core/round-comparison";
import type { RoundDate } from "../../../src/core/round-comparison";
import { ComparisonSamples, FirstRoundPicks, TrackingNotes } from "../../lib/comparison-notes";
import { percent } from "../../lib/panel-view";
import styles from "./visibility.module.css";

function answerChange(before: number, after: number, beforeAnswers: number, afterAnswers: number,
  beforeShare: number, afterShare: number) {
  return `${percent(beforeShare)} to ${percent(afterShare)} (${before} of ${beforeAnswers} to ${after} of ${afterAnswers} answers)`;
}

export function AttentionMovers({ attention, current, previous }: {
  attention: Attention; current: RoundDate; previous?: RoundDate;
}) {
  const { before, after, movers, reason, comparison } = attention;
  if (!before || !after || !previous) return null;
  const classes = (Object.keys(attentionLabels) as (keyof typeof attentionLabels)[]).filter(kind => movers[kind].length);
  return <section id="ai-attention-movers" className={`panel ${styles.panel} ${styles.movers}`} aria-labelledby="attention-heading">
    <h2 id="attention-heading">AI attention movers</h2>
    <p>{comparisonText(current, previous, comparison?.models)}</p>
    {!reason && <p>{before.matchedAnswers} to {after.matchedAnswers} analyzed answers to matching models and open questions.{" "}
      Shares weight each model equally. <a href="/method/#ai-attention">Read the attention method.</a></p>}
    {comparison && <ComparisonSamples models={comparison.models} />}
    {classes.length ? <div className={styles.moverGroups}>
      {classes.map(kind => <div className={styles.moverGroup} key={kind}>
        <h3>{attentionLabels[kind]}</h3>
        <ol>
          {movers[kind].map(({ id, name, symbol, rank, before: first, after: last, smallSample }) => <li key={id}>
            <a href={`/visibility/?q=${encodeURIComponent(id)}#find-token`}><strong>{symbol.toUpperCase()}</strong>{" "}
              {name}</a>{rank !== null && <span className={styles.moverRank}> · Market cap #{rank}</span>}
            <p>Named {answerChange(first.named, last.named, before.matchedAnswers, after.matchedAnswers, first.namedShare, last.namedShare)}</p>
            <p>Picked {answerChange(first.picked, last.picked, before.matchedAnswers, after.matchedAnswers, first.pickedShare, last.pickedShare)}</p>
            {smallSample && <p>Small sample</p>}
          </li>)}
        </ol>
      </div>)}
    </div> : <p>{reason ?? "No changes met the attention criteria in this comparison."}</p>}
    {comparison && <>
      <FirstRoundPicks models={comparison.models} />
      <TrackingNotes {...comparison.tracking} />
    </>}
  </section>;
}
