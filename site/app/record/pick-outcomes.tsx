import { OutcomeTime } from "../../lib/outcome-price";
import type { RecordPayload } from "../../lib/panel-data";
import { percent, percentagePoints, quantity } from "../../lib/panel-view";
import styles from "../../lib/panel-view.module.css";

type PickOutcomeProps = Pick<RecordPayload["picks"][number], "benchmark" | "horizons">;
type PriceReturn = NonNullable<PickOutcomeProps["horizons"]>[number]["assetReturn"];

const priceStatus: Record<PriceReturn["priceStatus"], string> = {
  scored: "Priced",
  "waiting-for-close": "Waiting for target close",
  "waiting-for-entry": "Waiting for entry price",
  "missing-price": "Missing usable close price",
};

function PriceReturnLine({ label, result }: { label: string; result: PriceReturn }) {
  return <span className={styles.note}>{label} · {result.priceStatus === "scored" && <>{percent(result.value)} · </>}
    {priceStatus[result.priceStatus]}</span>;
}

export function PickOutcomes({ benchmark, horizons }: PickOutcomeProps) {
  if (!horizons?.length) return <span className={styles.note}>Outcome data unavailable in this export</span>;
  return <ul className={styles.list} role="list">
    {horizons.map(({ days, closeAt, assetReturn, benchmarkReturn, excessReturn }) => <li key={days}>
      <strong>{quantity(days, "day")} target close</strong>
      <OutcomeTime at={closeAt} />
      <PriceReturnLine label="Asset return" result={assetReturn} />
      {benchmarkReturn ? <PriceReturnLine label={`${benchmark} return`} result={benchmarkReturn} />
        : <span className={styles.note}>No benchmark</span>}
      {excessReturn !== null && <span className={styles.note}>Vs. {benchmark} · {percentagePoints(excessReturn)}</span>}
    </li>)}
  </ul>;
}
