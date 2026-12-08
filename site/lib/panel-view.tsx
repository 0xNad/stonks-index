import type { ReactNode } from "react";
import { EmptyState } from "../app/screen";
import { StonksGuy } from "./stonks-guy";
import { TableScroll } from "./table-scroll";
import styles from "./panel-view.module.css";

const percentage = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });
const points = new Intl.NumberFormat("en", { signDisplay: "exceptZero", maximumFractionDigits: 1 });

export const percent = (value: number | null) => value === null ? "—" : percentage.format(value);
export const percentagePoints = (value: number) => points.format(value * 100) + " pp";
export const quantity = (count: number, singular: string, plural = singular + "s") => `${count} ${count === 1 ? singular : plural}`;

export function DataTable({ title, children }: { title: string; children: ReactNode }) {
  return <TableScroll className="panel" label={title}>
    <table className={styles.table}>
      <caption className="visually-hidden">{title}</caption>
      {children}
    </table>
  </TableScroll>;
}

export function MarketCredit() {
  return <p className={styles.note}>Data by <a href="https://www.coingecko.com/">CoinGecko</a></p>;
}

export function DataError({ href }: { href: "/minds/" | "/record/" | "/snapshot/" }) {
  return <EmptyState title="Published data could not be loaded.">
    <p><a href={href}>Retry</a></p>
  </EmptyState>;
}

export function DataLoading() {
  return <div className={`panel ${styles.skeleton}`}>
    <p className="visually-hidden">Loading…</p>
    <StonksGuy mood="neutral" size="var(--character-empty)" decorative />
    <div aria-hidden="true"><span /><span /><span /></div>
  </div>;
}
