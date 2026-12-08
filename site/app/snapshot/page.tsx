import { comparisonGap } from "../../../src/core/round-comparison";
import { ComparisonSamples, FirstRoundPicks, TrackingNotes } from "../../lib/comparison-notes";
import { coverageText } from "../../../src/core/answer-coverage";
import { modelStyle } from "../../lib/model-colour";
import type { Proof } from "../../../src/core/types";
import proofs from "../../.generated/proofs.json";
import type { SnapshotPayload } from "../../lib/panel-data";
import { loadPanelData } from "../../lib/panel-data";
import { DataError, DataTable, MarketCredit, percentagePoints, quantity } from "../../lib/panel-view";
import styles from "../../lib/panel-view.module.css";
import { editorialMetadata } from "../../lib/share-metadata";
import { EmptyState, Screen } from "../screen";

export const metadata = editorialMetadata("/snapshot/");

type Move = SnapshotPayload["biggestMoves"][number];

function PickCount({ count, of }: { count: number; of: number }) {
  return <>{count} of {of} analyzed open answers</>;
}

function PickShare({ rate }: { rate: Move["before"] }) {
  return <>{rate.share !== null && `${(rate.share * 100).toFixed(1)}% · `}<PickCount {...rate} /></>;
}

function BiggestMoves({ moves, comparison }: { moves: Move[]; comparison: NonNullable<SnapshotPayload["comparison"]> }) {
  return <section className={styles.stack}>
    <h2>Biggest moves in pick share</h2>
    {moves.length === 0 ? <p>Pick shares held steady across the matched answers.</p>
      : <>
        <DataTable title="Biggest changes in the share of open answers">
          <thead><tr>
            <th scope="col">Asset</th>
            <th scope="col"><time dateTime={comparison.from}>{comparison.from}</time> UTC</th>
            <th scope="col"><time dateTime={comparison.through}>{comparison.through}</time> UTC</th>
            <th scope="col">Change</th>
          </tr></thead>
          <tbody className={styles.moves}>{moves.map(({ asset, before, after, change, kind, smallSample }) => <tr key={asset.id}>
            <th scope="row">{asset.name}<span className={styles.note}>{asset.symbol.toUpperCase()}</span></th>
            <td><PickShare rate={before} /></td>
            <td><PickShare rate={after} /></td>
            <td data-direction={change > 0 ? "up" : change < 0 ? "down" : undefined}>{percentagePoints(change)}{kind === "dropped" && " · Dropped"}{smallSample && " · Small sample"}</td>
          </tr>)}</tbody>
        </DataTable>
      </>}
  </section>;
}

function Snapshot({ data }: { data: SnapshotPayload }) {
  const { week, comparison, comparisonDetails, newNames, rises, biggestMoves, models } = data;
  if (!week) return <EmptyState title="No committed readings yet." />;
  const firstRound = (proofs as Proof[]).find(({ sequence }) => sequence === 1)?.roundId
    ?? (week.baseline ? week.through : null);
  return <div className={styles.sections}>
    <p className={styles.note}>
      {firstRound && week.from < firstRound ? <>
        {quantity(week.rounds, "day")} with readings since the record began on <time dateTime={firstRound}>{firstRound}</time> UTC
      </> : <>
        <time dateTime={week.from}>{week.from}</time> to <time dateTime={week.through}>{week.through}</time> UTC
        {" · "}{week.rounds} of 7 days with readings
      </>}<br />
      Open calls · {coverageText(week.coverage)}
    </p>
    {week.baseline ? <p>First round · baseline for future comparisons.</p>
      : !comparison ? <p>A comparison needs analyzed answers from the same model and question in both published rounds.
        {comparisonDetails && ` Previous round ${comparisonDetails.previous.roundId}. ${comparisonGap(week.through, comparisonDetails.previous.roundId)}`}</p> : <>
      <p className={styles.note}>Latest comparison · <time dateTime={comparison.from}>{comparison.from}</time> to{" "}
        <time dateTime={comparison.through}>{comparison.through}</time> UTC · {quantity(comparison.models, "matched model")}. {comparisonGap(comparison.through, comparison.from)}<br />
        Model-weighted change. Each model counts equally across its matched questions.<br />
        Earlier matched open calls · {coverageText(comparison.before)}<br />
        Latest matched open calls · {coverageText(comparison.after)}
      </p>
      <div className={styles.digestGrid}>
        <section className={`panel lift ${styles.digest}`}>
          <h2>New names</h2>
          {newNames.length === 0 ? <p>No new picks across the matched answers.</p>
            : <ul className={styles.list} role="list">{newNames.map(({ asset, before, after, smallSample }) => <li key={asset.id}>
              {asset.name} <span className={styles.note}>{asset.symbol.toUpperCase()}</span>
              <p className={styles.note}><PickShare rate={before} /> to <PickShare rate={after} />{smallSample && " · Small sample"}</p>
            </li>)}</ul>}
        </section>
        <section className={`panel lift ${styles.digest}`}>
          <h2>Rising names</h2>
          {rises.length === 0 ? <p>No previously picked asset gained pick share.</p>
            : <ul className={styles.list} role="list">{rises.map(({ asset, before, after, change, smallSample }) => <li key={asset.id}>
              {asset.name} <span className={styles.note}>{asset.symbol.toUpperCase()} · {percentagePoints(change)}</span>
              <p className={styles.note}><PickShare rate={before} /> to <PickShare rate={after} />{smallSample && " · Small sample"}</p>
            </li>)}</ul>}
        </section>
      </div>
      <BiggestMoves moves={biggestMoves} comparison={comparison} />
    </>}
    {comparisonDetails && <>
      <ComparisonSamples models={comparisonDetails.models} />
      <FirstRoundPicks models={comparisonDetails.models} />
      <TrackingNotes {...comparisonDetails.tracking} />
    </>}
    <section className={`panel lift ${styles.digest}`}>
      <h2>By model</h2>
      <ul className={styles.list} role="list">{models.map(model => <li key={model.memberId}>
        <strong className="model-label" style={modelStyle(model.memberId)}>{model.label}</strong>{model.versions.length > 0 && <span className={styles.note}> · {model.versions.join(", ")}</span>}
        {" · "}{model.topPick ? <>Most picked {model.topPick.name} in <PickCount {...model.topPick} /></>
          : model.coverage.analyzed ? "No resolved picks" : "No analyzed open answers"}
        <p className={styles.note}>{coverageText(model.coverage)}</p>
      </li>)}</ul>
    </section>
    <MarketCredit />
  </div>;
}

export default function SnapshotPage() {
  const result = loadPanelData("snapshot");
  return <Screen section="/snapshot/" title="Weekly snapshot" intro="Open answers and each model’s most-picked asset over the past week.">
    {result.status === "ready" ? <Snapshot data={result.data} />
      : result.status === "error" ? <DataError href="/snapshot/" />
      : <EmptyState title="No committed readings yet." />}
  </Screen>;
}
