import { StonksGuy } from "../../lib/stonks-guy";
import { Screen } from "../screen";
import styles from "./assets.module.css";

export default function AssetLoading() {
  return <Screen section="/assets/" title="Assets">
    <div role="status" className={`panel ${styles.section}`}>
      <StonksGuy mood="neutral" size="var(--character-empty)" decorative />
      <p>Loading asset readings…</p>
      <div className={styles.skeleton} aria-hidden="true" />
    </div>
  </Screen>;
}
