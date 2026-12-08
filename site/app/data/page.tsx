import Link from "next/link";
import { FEED_ATTRIBUTION } from "../../../src/core/feed";
import files from "../../.generated/public-data.json";
import { curlExample, dexAttribution, fetchExample, marketAttribution, proofPath, schemaRule, updateTime } from "../../lib/public-data";
import { editorialMetadata } from "../../lib/share-metadata";
import { Screen } from "../screen";
import styles from "./data.module.css";

export const metadata = editorialMetadata("/data/");

const bytesFormat = new Intl.NumberFormat("en");

export default function DataPage() {
  return <Screen section="/data/" title="Data" intro={updateTime}>
    <article className={styles.data}>
      <section className={`panel ${styles.section}`} aria-labelledby="data-files">
        <h2 id="data-files">Public files</h2>
        <p>{schemaRule} Sizes are for this export.</p>
        <ul className={styles.files} role="list">
          {files.map(({ file, schema, description, bytes }) => <li key={file}>
            <div>
              <a href={`/${file}`} download={file.endsWith(".csv") || undefined}><code>{file}</code></a>
              <p>{description}</p>
            </div>
            <div className={styles.fileDetails}>
              <code>{schema}</code>
              <span>{bytesFormat.format(bytes)} bytes</span>
            </div>
          </li>)}
        </ul>
        <p><a href="/llms.txt">llms.txt</a> is the plain-text guide for agents.</p>
      </section>
      <section className={`panel ${styles.section}`} aria-labelledby="data-examples">
        <h2 id="data-examples">Top picks from the latest analyzed round</h2>
        <h3>Shell with jq</h3>
        <pre><code>{curlExample}</code></pre>
        <h3>TypeScript</h3>
        <pre><code>{fetchExample}</code></pre>
      </section>
      <p>Credit market data as <a href={FEED_ATTRIBUTION.coinGecko}>{marketAttribution}</a> and DEX observations as
        {" "}<a href={FEED_ATTRIBUTION.geckoTerminal}>{dexAttribution}</a>.</p>
      <p>Verify the Solana commitment to the original answers on the <Link href={proofPath}>Proof page</Link>.
        Readings are derived from those answers.</p>
    </article>
  </Screen>;
}
