import { ArrowDown, ArrowUp } from "lucide-react";
import styles from "./home.module.css";

export const signed = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(1)}`;

export function PriceMove({ value }: { value: number | null }) {
  if (value === null) return <>Unavailable</>;
  const Icon = value < 0 ? ArrowDown : ArrowUp;
  return <span className={styles.priceMove} data-direction={value < 0 ? "down" : value > 0 ? "up" : undefined}>
    {value !== 0 && <Icon className="icon" aria-hidden="true" />}
    {signed(value)}%
  </span>;
}
