import { formatUsd } from "./asset-display";

const compactUsd = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1,
});
const exactUsd = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", maximumFractionDigits: 20,
});

export function UsdAmount({ value }: { value: number | null }) {
  if (value === null || Math.abs(value) < 100_000) return <>{formatUsd(value)}</>;
  const exact = exactUsd.format(value);
  return <span title={exact}>
    <span aria-hidden="true">{compactUsd.format(value)}</span>
    <span className="visually-hidden">{exact}</span>
  </span>;
}
