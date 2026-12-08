const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const lowPrice = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumSignificantDigits: 3 });
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat("en-US", {
  style: "percent", maximumFractionDigits: 2, signDisplay: "exceptZero",
});
const time = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export const formatUsd = (value: number | null) =>
  value === null ? "Unavailable" : (value > 0 && value < 0.01 ? lowPrice : usd).format(value);
export const formatNumber = (value: number | null) => value === null ? "Unavailable" : number.format(value);
export const formatPercent = (value: number | null) => value === null ? "Unavailable" : percent.format(value);
export const formatTime = (value: string) => `${time.format(new Date(value))} UTC`;
export const assetHref = (id: string) => `/assets/${id}/`;
