import { FEED_ATTRIBUTION, FEED_JSON, FEED_RSS, FEED_SCHEMA } from "../../../src/core/feed";
import { editorialMetadata } from "../../lib/share-metadata";
import { Screen } from "../screen";

export const metadata = editorialMetadata("/feed/");

export default function FeedPage() {
  return <Screen section="/feed/" title="Feed"
    intro="Read each round in a script or subscribe in an RSS reader.">
    <article className="editorial">
      <p>Both feeds update after the daily round commits. Rounds start at 14:00 UTC, with publication after processing.</p>
      <section>
        <h2><a href={`/${FEED_JSON}`}>JSON feed</a></h2>
        <p>Schema <code>{FEED_SCHEMA}</code> lists rounds newest first. Each round includes its ID and sequence,
          UTC commit time, proof link and Solana cluster, the panel and its model versions, and the Stonks Index
          value and band. <code>readingReady</code> tells you whether the readings are available.</p>
        <p>Each open question lists resolved assets with a majority in at least one model. Picks include the
          asset ID, ticker, CoinGecko ID and, when known, Solana mint. The agreement count gives the number of
          models with a majority out of those with analyzed answers. Mindshare is a model-weighted fraction
          from 0 to 1. The change label uses the board’s matched-round comparison. A liquidity flag, when
          present, says <code>thin</code> or <code>unchecked</code>.</p>
      </section>
      <section>
        <h2><a href={`/${FEED_RSS}`}>RSS feed</a></h2>
        <p>RSS 2.0 has one item per round with the leading majority picks, a plain-text summary and a link to the board.</p>
      </section>
      <p>Powered by <a href={FEED_ATTRIBUTION.coinGecko}>CoinGecko</a>.
        On-chain data provided by <a href={FEED_ATTRIBUTION.geckoTerminal}>GeckoTerminal</a>.
        These feeds report what models said. This is not advice.</p>
    </article>
  </Screen>;
}
