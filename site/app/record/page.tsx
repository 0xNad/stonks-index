import Link from "next/link";
import { modelStyle } from "../../lib/model-colour";
import { Fragment } from "react";
import type { Proof } from "../../../src/core/types";
import manifest from "../../.generated/proofs.json";
import { assetHref } from "../../lib/asset-display";
import { StonksGuy } from "../../lib/stonks-guy";
import { OutcomePrice, OutcomeTime } from "../../lib/outcome-price";
import type { RecordPayload } from "../../lib/panel-data";
import { loadPanelData } from "../../lib/panel-data";
import { DataError, DataTable, MarketCredit, quantity } from "../../lib/panel-view";
import styles from "../../lib/panel-view.module.css";
import { explorerUrl } from "../../lib/proof-files";
import { formatRecordReturn, oneDayPickCounts, scoredPicks } from "../../lib/record-display";
import type { RecordMetric } from "../../lib/record-display";
import { VerifyRoundButton } from "../proof/verify-round-button";
import { editorialMetadata } from "../../lib/share-metadata";
import { EmptyState, Screen } from "../screen";
import { PickOutcomes } from "./pick-outcomes";

export const metadata = editorialMetadata("/record/");

const proofs = manifest as Proof[];
const DAY_MS = 86_400_000;
type Horizon = RecordPayload["models"][number]["horizons"][number];

function ReturnCell({ figure, scale, metric }: { figure: Horizon[RecordMetric]; scale: number; metric: RecordMetric }) {
  return <td>
    {figure.status === "too early" ? <span className={styles.early}>Too early</span>
      : <>
        {formatRecordReturn(figure.value, metric)}
        <ReturnBar value={figure.value} scale={scale} />
      </>}
    <span className={styles.note}>{scoredPicks(figure.count)} · {figure.pending} pending
      · {figure.unavailable ?? 0} unavailable</span>
  </td>;
}

function ReturnBar({ value, scale }: { value: number; scale: number }) {
  const width = Math.abs(value) / scale * 50;
  return <span className={`${styles.track} ${styles.returnTrack}`} aria-hidden="true">
    <span className={styles.fill}
      style={{ insetInlineStart: `${value < 0 ? 50 - width : 50}%`, inlineSize: `${width}%` }} />
  </span>;
}

function Returns({ models }: { models: RecordPayload["models"] }) {
  return <>
    <p>Each pick’s return runs from its first CoinGecko price at or after the commit to the first UTC
      daily close at least 1, 3 or 7 days after the commit. Each mean needs 30 scored picks for that model version and horizon.</p>
    <ReturnsTable title="Average asset return" models={models} metric="assetReturn" />
    <p>Excess return subtracts the question’s benchmark return using its own entry price and the same close time. BTC benchmarks the
      general crypto, $1,000, memecoin and AI token questions. SOL benchmarks the Solana question. Stock
      picks contribute to the asset return only.</p>
    <ReturnsTable title="Average excess return" models={models} metric="excessReturn" />
    <p className={styles.note}>Pending picks are waiting for an entry price or the target close. Picks can repeat across days.
      Returns assume CoinGecko prices were tradeable.</p>
  </>;
}

function ReturnOverview({ models }: { models: RecordPayload["models"] }) {
  const allPending = models.every(({ horizons }) => horizons.every(({ assetReturn, excessReturn }) =>
    assetReturn.count === 0 && excessReturn.count === 0));
  if (!allPending) return <Returns models={models} />;

  const { pending, unavailable } = oneDayPickCounts(models);
  return <>
    <div className={`panel ${styles.pendingFinding}`}>
      <StonksGuy mood="neutral" size="var(--character-empty)" decorative />
      <p className="finding">No returns scored yet. {quantity(pending, "pick")} pending.
        {unavailable > 0 && ` ${quantity(unavailable, "pick")} unavailable.`}</p>
    </div>
    <details>
      <summary className="disclosure-summary">Return details and scoring method</summary>
      <div className={styles.stack}><Returns models={models} /></div>
    </details>
  </>;
}

function MajorityPickOutcomes({ picks, models }: Pick<RecordPayload, "picks" | "models">) {
  const labels = new Map(models.map(({ memberId, model, label }) => [JSON.stringify([memberId, model]), label]));
  return <section className={styles.stack}>
    <h2>Majority pick outcomes</h2>
    <p><a href="/record.json" download>Download Record JSON</a></p>
    <DataTable title="Outcomes, ask times and prices for majority picks">
      <thead><tr><th scope="col">Pick</th><th scope="col">Outcomes by horizon</th><th scope="col">Round and question</th>
        <th scope="col">Asked at</th><th scope="col">Prices at</th><th scope="col">Entry at</th></tr></thead>
      <tbody>{picks.map(pick => {
        const { roundId, assetId, assetName, model, memberId, question, questionId, askTimes, start, entry, pickCount, answerCount } = pick;
        return <tr key={JSON.stringify([roundId, assetId, memberId, questionId])}>
          <th scope="row">
            <Link href={assetHref(assetId)}>{assetName}</Link>
            <span className={styles.note}><span className="model-label" title={model} style={modelStyle(memberId)}>
              {labels.get(JSON.stringify([memberId, model])) ?? memberId}
            </span></span>
            {pickCount !== undefined && answerCount !== undefined &&
              <span className={styles.note}>Picked in {pickCount} of {answerCount} answers</span>}
          </th>
          <td><PickOutcomes benchmark={pick.benchmark} horizons={pick.horizons} /></td>
          <td><Link href={`/proof/#${roundId}`}>{roundId}</Link><span className={styles.note}>{question}</span></td>
          <td>{askTimes?.length ? askTimes.map((at, index) => <Fragment key={`${at}/${index}`}>
            {index > 0 && <br />}<OutcomeTime at={at} />
          </Fragment>) : "Not recorded"}</td>
          <td><OutcomePrice priceUsd={start.priceUsd} at={start.snapshotAt} /></td>
          <td>{entry ? <OutcomePrice priceUsd={entry.priceUsd} at={entry.at} /> : "Waiting for entry price"}</td>
        </tr>;
      })}</tbody>
    </DataTable>
    <MarketCredit />
  </section>;
}

function ReturnsTable({ title, models, metric }: { title: string; models: RecordPayload["models"]; metric: RecordMetric }) {
  const scale = Math.max(0, ...models.flatMap(model => model.horizons.map(horizon =>
    Math.abs(horizon[metric].value ?? 0)))) || 1;
  return <DataTable title={title}>
    <thead><tr><th scope="col">Model</th>
      {models[0]!.horizons.map(({ days }) => <th key={days} scope="col">{quantity(days, "day")}</th>)}
    </tr></thead>
    <tbody>{models.map(model => <tr key={JSON.stringify([model.memberId, model.model])} style={modelStyle(model.memberId)}>
      <th scope="row"><span className="model-label">{model.label}</span><span className={styles.note}>{model.model}
        {!!model.unread && ` · ${model.unread} unread`}</span></th>
      {model.horizons.map(horizon => <ReturnCell key={horizon.days} figure={horizon[metric]} scale={scale} metric={metric} />)}
    </tr>)}</tbody>
  </DataTable>;
}

function RoundProofs({ unreadByRound, unscoredByRound = {} }: Pick<RecordPayload, "unreadByRound" | "unscoredByRound">) {
  const statusLabels = {
    "scoring-pending": "Scoring pending",
    "scoring-unavailable": "Scoring unavailable",
    "readings-pending": "Readings pending",
  };
  return <section className={styles.stack}>
    <h2>Round proofs</h2>
    {proofs.length === 0 ? <p>No committed rounds yet.</p> : <ol className="proof-list" role="list">
      {proofs.map((proof, index) => <Fragment key={proof.roundId}>
        {index > 0 && <RoundGap older={proof.roundId} newer={proofs[index - 1]!.roundId} />}
        <li className="panel proof-row">
          <div className="proof-summary">
            <div>
              <Link href={`/proof/#${proof.roundId}`}>Round {proof.sequence}</Link>
              <time dateTime={proof.roundId}>{proof.roundId} UTC</time>
              {!!unreadByRound[proof.roundId] && <span className={styles.note}>{unreadByRound[proof.roundId]} unread</span>}
              {unscoredByRound[proof.roundId] && <span className={styles.note}>
                {statusLabels[unscoredByRound[proof.roundId]!]}
              </span>}
            </div>
            <dl className="proof-fields">
              <div><dt>Answers SHA-256</dt><dd><code>{proof.answersSha256.slice(0, 12)}…</code></dd></div>
              <div><dt>Solana · {proof.cluster}</dt><dd><a href={explorerUrl(proof)}>Transaction</a></dd></div>
            </dl>
          </div>
          <div className="proof-body"><VerifyRoundButton roundId={proof.roundId} sequence={proof.sequence} /></div>
        </li>
      </Fragment>)}
    </ol>}
  </section>;
}

function RoundGap({ older, newer }: { older: string; newer: string }) {
  const first = Date.parse(older) + DAY_MS;
  const last = Date.parse(newer) - DAY_MS;
  if (first > last) return null;
  const from = new Date(first).toISOString().slice(0, 10);
  const through = new Date(last).toISOString().slice(0, 10);
  return <li className={styles.note}>No committed round · <time dateTime={from}>{from}</time>
    {from !== through && <> to <time dateTime={through}>{through}</time></>} UTC
  </li>;
}

export default function RecordPage() {
  const result = loadPanelData("record");
  return <Screen section="/record/" title="Record" intro="How the models’ majority picks from open questions performed.">
    <div className={styles.sections}>
      <section className={styles.stack}>
        <h2>Returns</h2>
        {result.status === "error" ? <DataError href="/record/" />
          : result.status === "ready" && result.data.models.length ? <ReturnOverview models={result.data.models} />
          : <EmptyState mascot title="Too early">
            <p>No scored picks yet. Each figure needs 30 scored picks.</p>
          </EmptyState>}
      </section>
      {result.status === "ready" && result.data.picks.length > 0 &&
        <MajorityPickOutcomes picks={result.data.picks} models={result.data.models} />}
      <RoundProofs unreadByRound={result.status === "ready" ? result.data.unreadByRound ?? {} : {}}
        unscoredByRound={result.status === "ready" ? result.data.unscoredByRound : undefined} />
    </div>
  </Screen>;
}
