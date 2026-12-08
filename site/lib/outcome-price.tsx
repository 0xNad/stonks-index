import { formatUsd } from "./asset-display";

const utc = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" });

export function OutcomeTime({ at }: { at: string }) {
  return <time dateTime={at}>{utc.format(new Date(at))} UTC</time>;
}

export function OutcomePrice({ priceUsd, at }: { priceUsd: number | null; at: string }) {
  return <>{formatUsd(priceUsd)} <OutcomeTime at={at} /></>;
}
