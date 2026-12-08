import Link from "next/link";
import type { HomeBoard } from "../../src/core/home";
import { panelPresence, questionLeaders } from "../../src/core/home-leaders";
import type { PanelPresence } from "../../src/core/home-leaders";
import { TrendChip } from "./board-question";
import styles from "./home.module.css";
import { questionTabHash } from "./question-tab";

const list = (items: string[]) => new Intl.ListFormat("en-GB", { type: "conjunction" }).format(items);
const answers = (count: number, kind = "") => `${count} ${kind}${count === 1 ? "answer" : "answers"}`;

function presenceLine({ answering, missed, unanalyzed }: PanelPresence) {
  return [
    `Answers from ${list(answering)}`,
    missed.length > 0 && `${list(missed)} missed this round`,
    unanalyzed.length > 0 && `no analyzed answers from ${list(unanalyzed)}`,
  ].filter(Boolean).join(" · ");
}

/** One short ranked list per open question. Each links to the asset and to the question's tab on the full board. */
export function QuestionLeaderBoxes({ board }: { board: HomeBoard }) {
  const questions = questionLeaders(board);
  const presence = panelPresence(board);
  return <section className={styles.section} aria-labelledby="top-picks">
    <div className={styles.sectionHead}>
      <h2 id="top-picks" className={styles.leadHeading}>Top picks by question</h2>
      {presence.answering.length > 0 && <p>{presenceLine(presence)}</p>}
    </div>
    <ul role="list" className={styles.leaders}>
      {questions.map(({ id, label, text, analyzed, leaders, more, unresolved }) =>
        <li key={id} className={`panel ${styles.leaderBox}`}>
          <h3 className={styles.leaderHead}>{label}</h3>
          <p className={styles.leaderQuestion}>{text} · {answers(analyzed, "analyzed ")}</p>
          {leaders.length > 0 ? <ol className={styles.leaderList}>
            {leaders.map(({ asset, picks, of, trend }) => <li key={asset.id}>
              <Link href={`/assets/${encodeURIComponent(asset.id)}/`} className={styles.leaderAsset}>
                <strong>{asset.name}</strong> <span>{asset.symbol.toUpperCase()}</span>
              </Link>
              <span className={styles.leaderCount}>{picks} of {of}</span>
              {trend && trend !== "dropped" && <TrendChip trend={trend} />}
            </li>)}
          </ol> : unresolved.length > 0 ? <>
            <ol className={styles.leaderList}>
              {unresolved.map(({ name, answers: count }) => <li key={name}>
                <strong className={styles.leaderAsset}>{name}</strong>
                <span className={styles.leaderCount}>named in {answers(count)}</span>
              </li>)}
            </ol>
            <p className={styles.note}>No CoinGecko price for these names, so they are never scored.</p>
          </> : <p>{analyzed ? "No picks." : "No analyzed answers this round."}</p>}
          <a className={styles.leaderMore} href={questionTabHash(id)}>
            {more > 0 ? `See all ${leaders.length + more} picks` : "See the answers"}
          </a>
        </li>)}
    </ul>
  </section>;
}
