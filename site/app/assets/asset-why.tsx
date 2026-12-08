import type { AssetPageData } from "../../../src/core/asset-page";
import { answerDisplay } from "../../../src/core/answer-display";
import { answerAnchor } from "../../../src/core/answer-links";
import { assetWhy } from "../../../src/core/asset-why";
import type { AssetQuoteSummary } from "../../lib/static-details";
import { AnswerCredit } from "./answer-credit";
import styles from "./assets.module.css";

type Props = Pick<AssetPageData, "members" | "questions"> & {
  assetId: string;
  roundId: string | undefined;
  quotes: AssetQuoteSummary[];
};

/**
 * The reason behind the asset's read: the passage naming the asset from one answer per model in the latest
 * round, linked to its full text. Openings, often disclaimers, stay in the full list below.
 */
export function AssetWhy({ assetId, roundId, quotes, members, questions }: Props) {
  const reasons = assetWhy(assetId, quotes, roundId, members.map(({ id }) => id));
  if (!reasons.length) return null;
  const names = new Map(members.map(({ id, label }) => [id, label]));
  const prompts = new Map(questions.map(({ id, text }) => [id, text]));
  return <section className={`panel ${styles.section}`} aria-labelledby="asset-why">
    <h2 id="asset-why">Why, in their words</h2>
    <p className={styles.note}>One answer from each model that named it on {roundId}. All answers are below.</p>
    <ul className={styles.quotes} role="list">
      {reasons.map(quote => <li key={quote.slotId}>
        <AnswerCredit memberId={quote.memberId} label={names.get(quote.memberId)}>{prompts.get(quote.questionId)}</AnswerCredit>
        <blockquote className={styles.quote}>{answerDisplay(quote.quote)}</blockquote>
        <a className={styles.whyLink} href={`#${answerAnchor(quote.roundId, quote.slotId)}`}>Full answer</a>
      </li>)}
    </ul>
  </section>;
}
