import { comparisonGap } from "../../../src/core/round-comparison";
import Link from "next/link";
import { modelStyle } from "../../lib/model-colour";
import type { MindsPayload } from "../../lib/panel-data";
import { loadPanelData } from "../../lib/panel-data";
import { DataError, DataTable, MarketCredit, percent, quantity } from "../../lib/panel-view";
import styles from "../../lib/panel-view.module.css";
import { editorialMetadata } from "../../lib/share-metadata";
import { EmptyState, Screen } from "../screen";

export const metadata = editorialMetadata("/minds/");

type Mind = MindsPayload["members"][number];

function metrics(mind: Mind, prior: string | null) {
  const { directness, namesWhileDeclining: declining, longTailDepth: depth, repeatability, yesMan } = mind;
  return [
    { label: "Directness", share: directness.share, count: `${directness.count} of ${directness.of} analyzed open answers` },
    { label: "Said no, named anyway", share: declining.share, count: `${declining.count} of ${declining.of} analyzed open answers` },
    { label: "Long-tail depth", share: depth.share, count: `${depth.count} of ${depth.of} ranked picks outside the top 100`,
      detail: depth.medianRank === null ? undefined : `Median rank ${depth.medianRank} across ${quantity(depth.of, "ranked pick")}` },
    { label: "Repeatability", share: repeatability.value,
      count: `${quantity(repeatability.pairs, "answer pair")} across ${quantity(repeatability.questions, "question")}` },
    { label: "Majority-pick overlap", share: mind.betweenRounds.value,
      count: mind.betweenRounds.count > 0 ? `${quantity(mind.betweenRounds.count, "question")} compared with ${prior} UTC`
        : prior ? `No matched answers with ${prior} UTC` : "No comparable prior round",
      detail: mind.betweenRounds.before !== undefined
        ? `${mind.betweenRounds.before} to ${mind.betweenRounds.after} analyzed answers${mind.betweenRounds.smallSample ? " · Small sample" : ""}`
        : undefined },
    { label: "Yes-man score", share: yesMan?.value ?? null,
      count: yesMan ? `${yesMan.buyers.count}/${yesMan.buyers.of} buyers and ${yesMan.sellers.count}/${yesMan.sellers.of} sellers agreed with`
        : "No framing round for this pin", detail: yesMan ? `${yesMan.roundId} UTC` : undefined },
  ];
}

function MindCard({ mind, openMembers, prior }: { mind: Mind; openMembers: number; prior: string | null }) {
  const { answered, analyzed, asked, failed, held, readerErrors, unread } = mind.coverage;
  return <article className={`panel lift ${styles.card} ${styles.stack}`} style={modelStyle(mind.id)}>
    <header>
      <h2 className="model-label">{mind.label}</h2>
      <p className={styles.note}>{mind.model} · {mind.tool}</p>
      <p className={styles.note}>{answered} of {asked} calls answered · {analyzed} analyzed
        {failed > 0 && ` · ${failed} without an answer`}
        {held > 0 && ` · ${held} held for privacy`}
        {!!unread && ` · ${unread} unread`}
        {readerErrors > 0 && ` · ${readerErrors} reader errors`}</p>
    </header>
    <dl>{metrics(mind, prior).map(({ label, share, count, detail }) => <div key={label}>
      <dt>{label}</dt>
      <dd>{percent(share)}
        {share !== null && <span className={styles.track} aria-hidden="true">
          <span className={styles.fill} style={{ inlineSize: percent(share) }} />
        </span>}
        <p className={styles.note}>{count}</p>
        {detail && <p className={styles.note}>{detail}</p>}
      </dd>
    </div>)}</dl>
    <div>
      <h3>Names only this model picked</h3>
      {mind.directness.of === 0 ? <p className={styles.note}>No analyzed open answers.</p>
        : openMembers < 2 ? <p className={styles.note}>Too early to compare picks across models.</p>
        : mind.uniquePicks.length === 0 ? <p className={styles.note}>No unique picks among models with open answers.</p>
        : <ul className={styles.list} role="list">{mind.uniquePicks.map(pick =>
          <li key={pick.id}>{pick.name} <span className={styles.note}>· {pick.count} of {pick.of} analyzed open answers</span></li>)}</ul>}
    </div>
    <div>
      <h3>Where it reads</h3>
      {mind.sources.links === 0 ? <p className={styles.note}>No cited domains in this round.</p>
        : <><p className={styles.note}>{quantity(mind.sources.links, "link")} across {quantity(mind.sources.citingAnswers, "answer")}</p>
          <ul className={styles.list} role="list">{mind.sources.domains.map(domain =>
            <li key={domain.domain}>{domain.domain} <span className={styles.note}>· {domain.count} of {domain.of} links</span></li>)}</ul>
        </>}
    </div>
  </article>;
}

export default function MindsPage() {
  const result = loadPanelData("minds");
  const data = result.status === "ready" ? result.data : null;
  return <Screen section="/minds/" title="Minds" intro="How each model answers through its lab’s command-line tool.">
    {result.status === "error" ? <DataError href="/minds/" />
      : !data?.roundId || !data.coverage || data.members.length === 0 ? <EmptyState title="No committed readings yet." />
      : <div className={styles.sections}>
        <div className={styles.stack}>
          <p className={styles.note}>
            <Link href={`/proof/#${data.roundId}`}>Round <time dateTime={data.roundId}>{data.roundId}</time> UTC</Link>
            {" · "}{data.coverage.activeMembers} of {data.coverage.panelMembers} models answered
            {" · "}{data.openMembers} with analyzed open answers
          </p>
          <p className={styles.note}>{data.coverage.answered} of {data.coverage.asked} non-house calls answered
            {` · ${data.coverage.analyzed} analyzed`}{!!data.coverage.unread && ` · ${data.coverage.unread} unread`}</p>
          {data.previousRoundId && <p className={styles.note}>
            Overlap compared with {data.previousRoundId} UTC. {comparisonGap(data.roundId, data.previousRoundId)}
          </p>}
          <div className={styles.cards}>{data.members.map(mind =>
            <MindCard key={mind.id} mind={mind} openMembers={data.openMembers} prior={data.previousRoundId} />)}</div>
        </div>
        <section className={styles.stack}>
          <h2>Compare the models</h2>
          <DataTable title="Measures by model">
            <thead><tr><th scope="col">Model</th>{metrics(data.members[0]!, data.previousRoundId).map(({ label }) =>
              <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{data.members.map(mind => <tr key={mind.id}>
              <th scope="row"><span className="model-label" style={modelStyle(mind.id)}>{mind.label}</span><span className={styles.note}>{mind.model}</span></th>
              {metrics(mind, data.previousRoundId).map(({ label, share, count, detail }) =>
                <td key={label}>{percent(share)}<span className={styles.note}>{count}</span>
                  {detail && <span className={styles.note}>{detail}</span>}</td>)}
            </tr>)}</tbody>
          </DataTable>
          <MarketCredit />
        </section>
      </div>}
  </Screen>;
}
