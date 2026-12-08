import type { RecordPayload } from "./panel-data";
import { percent, percentagePoints, quantity } from "./panel-view";

export type RecordMetric = "assetReturn" | "excessReturn";

export function formatRecordReturn(value: number, metric: RecordMetric) {
  return metric === "excessReturn" ? percentagePoints(value) : percent(value);
}

export const scoredPicks = (count: number) => `${quantity(count, "pick")} scored`;

export function oneDayPickCounts(models: RecordPayload["models"]) {
  let scored = 0;
  let pending = 0;
  let unavailable = 0;
  for (const { horizons } of models) {
    // The one-day asset count includes stocks and counts each pick once across horizons.
    const first = horizons.find(({ days }) => days === 1)?.assetReturn;
    scored += first?.count ?? 0;
    pending += first?.pending ?? 0;
    unavailable += first?.unavailable ?? 0;
  }
  return { scored, pending, unavailable };
}
