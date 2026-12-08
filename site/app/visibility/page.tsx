import Link from "next/link";
import type { VisibilityRound, VisibilitySources } from "../../../src/core/visibility";
import { visibilitySearchIndex } from "../../../src/core/visibility";
import { modelStyle } from "../../lib/model-colour";
import { MarketCredit, percent, quantity } from "../../lib/panel-view";
import { visibilityDescription, visibilityShare, visibilityTitle } from "../../lib/share-content";
import { shareMetadata } from "../../lib/share-metadata";
import { siteOrigin } from "../../lib/site-origin";
import { TableScroll } from "../../lib/table-scroll";
import { readVisibilityPayload } from "../../lib/visibility-data";
import { EmptyState, Screen } from "../screen";
import { AttentionMovers } from "./attention-movers";
import { TokenSearch } from "./token-search";
import styles from "./visibility.module.css";

export function generateMetadata() {
  const { rounds } = readVisibilityPayload();
  return shareMetadata("/visibility/", visibilityTitle, visibilityDescription, visibilityShare(rounds[0]));
}

function Bar({ share, series }: { share: number | null; series: "named" | "picked" }) {
  return <div className={styles.bar} data-series={series}>
    <span className={styles.track}>{share !== null && <span className={styles.fill} style={{ inlineSize: `${share * 100}%` }} />}</span>
    <span className={styles.barValue}>{percent(share)}</span>
  </div>;
}

function RankChart({ buckets }: { buckets: VisibilityRound["buckets"] }) {
  return <section className={`panel ${styles.panel}`} aria-labelledby="market-cap">
    <h2 id="market-cap">Visibility by market-cap rank</h2>
    <div className={styles.chart} aria-hidden="true">
      <div className={styles.chartRow}><span>Group</span><span>Named</span><span>Picked</span></div>
      {buckets.map(({ id, label, namedShare, pickedShare }) => <div key={id} className={styles.chartRow}>
        <span>{label}</span><Bar share={namedShare} series="named" /><Bar share={pickedShare} series="picked" />
      </div>)}
    </div>
    <details>
      <summary>View rank and Solana counts and shares</summary>
      <TableScroll label="Share of tracked assets named and picked">
        <table className={styles.table}>
          <caption className="visually-hidden">Share of tracked assets named and picked</caption>
          <thead><tr><th scope="col">Group</th><th scope="col">Tracked</th>
            <th scope="col">Named</th><th scope="col">Picked</th></tr></thead>
          <tbody>{buckets.map(bucket => <tr key={bucket.id}>
            <th scope="row">{bucket.label}</th><td>{bucket.tracked}</td>
            <td>{bucket.named}<small>{percent(bucket.namedShare)}</small></td>
            <td>{bucket.picked}<small>{percent(bucket.pickedShare)}</small></td>
          </tr>)}</tbody>
        </table>
      </TableScroll>
    </details>
  </section>;
}

function DomainList({ title, sources, model }: { title: string; sources: VisibilitySources; model?: string }) {
  return <article className={styles.sourceList}>
    <h3>{model ? <span className="model-label" style={modelStyle(model)}>{title}</span> : title}</h3>
    {sources.links === 0 ? <p>No cited links in the readings.</p> : <>
      <p>{quantity(sources.links, "cited link")}</p>
      <ol role="list">
        {sources.domains.map(({ domain, count, share }) => <li key={domain}>
          <span>{domain}</span><span>{count} · {percent(share)}</span>
        </li>)}
      </ol>
    </>}
  </article>;
}

function RoundHistory({ rounds }: { rounds: readonly VisibilityRound[] }) {
  return <section className={`panel ${styles.panel}`} aria-labelledby="visibility-history">
    <h2 id="visibility-history">Visibility over time</h2>
    <p>Each row uses that round’s tracked universe and analyzed open answers.</p>
    <TableScroll labelId="visibility-history">
      <table className={styles.table}>
        <caption className="visually-hidden">Tracked assets named and picked by round</caption>
        <thead><tr><th scope="col">Round (UTC)</th><th scope="col">Tracked</th>
          <th scope="col">Named</th><th scope="col">Picked</th></tr></thead>
        <tbody>{rounds.map(({ roundId, summary, openAnswers }) => <tr key={roundId}>
          <th scope="row"><Link href={`/proof/#${roundId}`} prefetch={false}><time dateTime={roundId}>{roundId}</time></Link></th>
          <td>{summary.tracked}</td>
          {openAnswers ? <>
            <td>{summary.named}<small>{percent(summary.namedShare)}</small></td>
            <td>{summary.picked}<small>{percent(summary.pickedShare)}</small></td>
          </> : <td colSpan={2}>No analyzed open answers</td>}
        </tr>)}</tbody>
      </table>
    </TableScroll>
  </section>;
}

export default function VisibilityPage() {
  const { rounds, attention } = readVisibilityPayload();
  const [latest, prior] = rounds;
  const leaving = attention.comparison?.tracking.leaving ?? [];
  const leftIds = new Set(leaving.map(({ id }) => id));
  const priorAssets = prior?.assets.filter(({ id }) => leftIds.has(id)).map(({ id, name, symbol }) => ({ id, name, symbol })) ?? [];
  return <Screen section="/visibility/" title="AI visibility" prefetch={false} eyebrow={latest &&
    <Link href={`/proof/#${latest.roundId}`} prefetch={false}>Round {latest.sequence} · <time dateTime={latest.roundId}>{latest.roundId}</time> UTC</Link>}>
    {!latest ? <EmptyState title="No committed rounds yet.">
      <p>Token visibility will appear when the first round is published.</p>
    </EmptyState> : <div className={styles.sections}>
      <section className={`panel ${styles.panel} ${styles.latest}`} aria-label="Latest round">
        {latest.openAnswers ? <>
          <p className="finding"><strong>{latest.summary.named} of {latest.summary.tracked}</strong>{" "}
            tracked coins were named in open answers. <b>{latest.summary.picked}</b> were picked.</p>
          <p>{quantity(latest.openAnswers, "analyzed open answer")} across{" "}
            {latest.models.filter(model => model.openAnswers > 0).length} of {quantity(latest.models.length, "panel model") + "."}</p>
        </> : <p>{latest.readingReady ? "No analyzed open answers in this round." : "Readings for this round are pending."}</p>}
      </section>
      <TokenSearch index={visibilitySearchIndex(latest.assets)}
        models={latest.models.map(({ id, label, openAnswers }) => ({ id, label, openAnswers }))}
        questions={latest.questions} round={latest.sequence} roundId={latest.roundId} openAnswers={latest.openAnswers}
        hasTrending={latest.assets.some(({ lists }) => lists.includes("trending"))}
        badgeOrigin={siteOrigin()} priorAssets={priorAssets} priorRound={prior?.sequence} />
      <AttentionMovers attention={attention} current={latest} previous={prior} />
      {latest.openAnswers > 0 && <RankChart buckets={latest.buckets} />}
      <section className={`panel ${styles.panel}`} aria-labelledby="visibility-sources">
        <h2 id="visibility-sources">Where the models get crypto information</h2>
        <p>Domains cited in the panel’s answers to this round. Shares use all cited links for the group shown.</p>
        {latest.readingReady ? <div className={styles.sources}>
          <DomainList title="All models" sources={latest.sources} />
          {latest.models.map(({ id, label, sources }) => <DomainList key={id} model={id} title={label} sources={sources} />)}
        </div> : <p>Source counts are pending.</p>}
      </section>
      {rounds.length > 1 && <RoundHistory rounds={rounds} />}
      <div className={styles.notes}>
        <p>Models choose which coins to name in open questions. “Asked directly” counts answers to the verdict question about that coin.
          “Named” includes reader-confirmed picks and fallbacks. “Picked” means the answer put the asset forward as a
          recommendation. <Link href="/method/#ai-visibility" prefetch={false}>Read the visibility method.</Link></p>
        <MarketCredit />
      </div>
    </div>}
  </Screen>;
}
