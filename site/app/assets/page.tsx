import Link from "next/link";
import { readAssetPayload } from "../../lib/asset-data";
import { assetHref } from "../../lib/asset-display";
import { editorialMetadata } from "../../lib/share-metadata";
import { EmptyState, Screen } from "../screen";
import styles from "./assets.module.css";

export const metadata = editorialMetadata("/assets/");

export default function AssetsPage() {
  const { assets } = readAssetPayload();
  return <Screen section="/assets/" title="Assets">
    {assets.length === 0 ? <EmptyState title="No asset readings yet.">
      <p>Assets appear here after their answers are on the record and read.</p>
    </EmptyState> : <ul className={styles.directory} role="list">
      {assets.map(asset => <li key={asset.id} className="panel lift">
        <Link href={assetHref(asset.id)}><span>{asset.name}</span> <small>{asset.symbol.toUpperCase()}</small></Link>
      </li>)}
    </ul>}
  </Screen>;
}
