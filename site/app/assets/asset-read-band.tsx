import type { VerdictBand } from "../../../src/core/verdict";
import report from "../../lib/home.module.css";
import { StonksGuy, VerdictStamp, verdictMood } from "../../lib/stonks-guy";
import styles from "./assets.module.css";

export function AssetReadBand({ sentences: [lead, support, ...also], band }: { sentences: string[]; band: VerdictBand }) {
  if (!lead) return null;
  return <section className={styles.assetRead} aria-labelledby="asset-read">
    <h2 id="asset-read" className="label">What the models said</h2>
    <div className={styles.readHeading}>
      <p className={report.readLead}>{lead}</p>
      {band && <VerdictStamp band={band} />}
    </div>
    {band && <StonksGuy mood={verdictMood(band)} size="var(--character-asset-read)"
      className={styles.readPresenter} decorative />}
    {support && <div className={styles.readBody}>
      <p className={report.readRest}>{support}</p>
      {also.length > 0 && <p className={report.readAlso}>{also.join(" ")}</p>}
    </div>}
  </section>;
}
