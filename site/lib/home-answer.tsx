import Link from "next/link";
import type { HomeAsset, HomeBoard } from "../../src/core/home";
import styles from "./home.module.css";
import { signed } from "./price-move";
import { StonksGuy, VerdictStamp, verdictMood } from "./stonks-guy";

const list = new Intl.ListFormat("en-GB", { type: "conjunction" });

/**
 * The top of the board: the answer to its question in large type, the sentences behind it, and the Stonks Index.
 * Everything the answer rests on stays on the full board below.
 */
export function HomeAnswer({ assets, sentences, board }: { assets: HomeAsset[]; sentences: string[]; board: HomeBoard }) {
  // The agreed picks are the headline when there are any; otherwise the first sentence is. The next sentence
  // supports the headline, and anything after it is smaller, so the answer reads first.
  const [lead, support, ...also] = assets.length ? [undefined, ...sentences] : sentences;
  return <section className={styles.todayRead} aria-labelledby="todays-read">
    <h2 id="todays-read" className="label">Today's read</h2>
    <div className={styles.readText}>
      {assets.length ? <p className={styles.readLead}>
        {list.formatToParts(assets.map(({ name }) => name)).map((part, index) => {
          const asset = part.type === "element" ? assets.find(({ name }) => name === part.value) : undefined;
          return asset ? <Link key={index} href={`/assets/${encodeURIComponent(asset.id)}/`}>{part.value}</Link>
            : part.value;
        })}
      </p> : lead && <p className={styles.readLead}>{lead}</p>}
      {support && <p className={styles.readRest}>{support}</p>}
      {also.length > 0 && <p className={styles.readAlso}>{also.join(" ")}</p>}
    </div>
    <StonksGuy mood={verdictMood(board.index.band)} size="var(--character-lead)" className={styles.presenter} decorative />
    <IndexLine board={board} />
  </section>;
}

function IndexLine({ board }: { board: HomeBoard }) {
  const { index } = board;
  if (index.value === null) return null;
  return <div className={styles.indexTile}>
    <p className={styles.indexHead}>
      <span className="label">Stonks Index</span>
      <span className={styles.indexScore}><strong>{index.value.toFixed(1)}</strong> / 100</span>
      {index.band && <VerdictStamp band={index.band} />}
    </p>
    <p className={styles.note}>
      How positive the models were about the {index.basketSize} basket {index.basketSize === 1 ? "coin" : "coins"}
      {index.change !== null && board.previousRoundId && ` · ${signed(index.change)} points since ${board.previousRoundId}`}
      {" · "}<a href="#round-stats">How it's calculated</a>
    </p>
  </div>;
}
