import Link from "next/link";
import { modelStyle } from "./model-colour";
import styles from "./home.module.css";
import { loadPanelData } from "./panel-data";
import type { RecordPayload } from "./panel-data";
import { quantity } from "./panel-view";
import { formatRecordReturn, oneDayPickCounts, scoredPicks } from "./record-display";

function waitingLine(models: RecordPayload["models"]) {
  const { scored, pending } = oneDayPickCounts(models);
  if (scored) return `Too early. ${scoredPicks(scored)} · ${pending} pending at 1 day.`;
  return pending ? `${quantity(pending, "pick")} ${pending === 1 ? "is" : "are"} waiting for their first result.` : null;
}

export function HomeRecord() {
  const result = loadPanelData("record");
  if (result.status !== "ready") return null;

  const { models } = result.data;
  const measured = models.flatMap(({ label, model, memberId, horizons }) => {
    const shortest = horizons.toSorted((a, b) => a.days - b.days).find(({ assetReturn, excessReturn }) =>
      assetReturn.status === "scored" || excessReturn.status === "scored");
    return shortest ? [{ label, model, memberId, ...shortest }] : [];
  });
  const waiting = measured.length ? null : waitingLine(models);
  if (!measured.length && waiting === null) return null;

  return <section className={`panel ${styles.recordStrip}`} aria-labelledby="how-picks-did">
    <h2 id="how-picks-did"><Link href="/record/">How the picks did</Link></h2>
    {waiting !== null ? <p>{waiting}</p> : <ul className={styles.recordModels} role="list">
      {measured.map(({ label, model, memberId, days, assetReturn, excessReturn }) =>
        <li key={JSON.stringify([memberId, model])}>
          <strong className="model-label" style={modelStyle(memberId)}>{label}</strong>
          <span className={styles.recordModel}>{model} · {quantity(days, "day")}</span>
          {assetReturn.status === "scored" && <span>
            {formatRecordReturn(assetReturn.value, "assetReturn")} average asset return ({scoredPicks(assetReturn.count)})
          </span>}
          {excessReturn.status === "scored" && <span>
            {formatRecordReturn(excessReturn.value, "excessReturn")} vs benchmark ({scoredPicks(excessReturn.count)})
          </span>}
        </li>)}
    </ul>}
  </section>;
}
