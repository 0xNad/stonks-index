import { AlertTriangle } from "lucide-react";
import Link from "next/link";
import { OutcomePrice } from "../../../lib/outcome-price";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import type { AssetPageData, AssetReturn } from "../../../../src/core/asset-page";
import { assetRead, assetVerdictBand } from "../../../../src/core/asset-read";
import type { HomeData } from "../../../../src/core/home";
import { poolAge, SOLANA_LIQUIDITY_FLOOR_USD, solanaCoverageApplies, solanaLiquidityFlag } from "../../../../src/core/onchain-coverage";
import type { CoverageValue, MissingCoverage, MissingMint } from "../../../../src/core/onchain-coverage";
import manifest from "../../../.generated/home.json";
import { assetStaticParams, readAssetPayload } from "../../../lib/asset-data";
import { assetHref, formatNumber, formatPercent, formatTime, formatUsd } from "../../../lib/asset-display";
import { badgeSiteOrigin, readBadgeIndex } from "../../../lib/badge-data";
import { PriceMove } from "../../../lib/price-move";
import { assetShare } from "../../../lib/share-content";
import { shareMetadata } from "../../../lib/share-metadata";
import { TableScroll } from "../../../lib/table-scroll";
import { UsdAmount } from "../../../lib/usd-amount";
import { readVisibilityPayload } from "../../../lib/visibility-data";
import { BadgeEmbed } from "../../badge-embed";
import { Screen } from "../../screen";
import { AssetHistory, AssetQuotes } from "../asset-answers";
import { AssetReadBand } from "../asset-read-band";
import { AssetWhy } from "../asset-why";
import styles from "../assets.module.css";

type Route = { params: Promise<{ assetId: string }> };
const horizons = [1, 3, 7] as const;

export const dynamicParams = false;

export function generateStaticParams() {
  return assetStaticParams();
}

export async function generateMetadata({ params }: Route) {
  const { assetId } = await params;
  const asset = readAssetPayload().assets.find(entry => entry.id === assetId);
  if (!asset) notFound();
  const badge = readBadgeIndex()?.badges.find(({ id }) => id === assetId);
  const { round, board } = manifest as HomeData;
  const content = assetShare(asset, badge, board ? null : round);
  const title = `${asset.name} (${content.eyebrow})`;
  const description = `See how AI models named or picked ${asset.name}, with market context and returns after picks.`;
  return { ...shareMetadata(assetHref(assetId), title, description, content), title: asset.name };
}

export default async function AssetPage({ params }: Route) {
  const { assetId } = await params;
  const asset = readAssetPayload().assets.find(entry => entry.id === assetId);
  if (!asset) notFound();
  const badge = readBadgeIndex()?.badges.find(({ id }) => id === assetId);
  const [visibility] = readVisibilityPayload().rounds;
  const band = assetVerdictBand(assetId, manifest as HomeData, visibility?.roundId);

  return <Screen section="/assets/" title={asset.name} prefetch={false}
    eyebrow={asset.symbol.toUpperCase() + (asset.market.tokenizedStock ? " · Tokenized stock on Solana" : "")}>
    <div className={styles.sections}>
      <AssetReadBand sentences={assetRead(asset, visibility, band)} band={band} />
      <AssetWhy assetId={asset.id} roundId={visibility?.roundId} quotes={asset.quotes.map(({ answer, ...quote }) => quote)}
        questions={asset.questions} members={asset.members} />
      <AssetHeader asset={asset} />
      {badge && <BadgeEmbed badge={badge} name={asset.name} origin={badgeSiteOrigin()} />}
      <RealityCheck asset={asset} />
      <AssetHistory history={asset.history} questions={asset.questions} members={asset.members} />
      <AssetQuotes quotes={asset.quotes.map(({ answer, ...quote }) => quote)} questions={asset.questions} members={asset.members} />
      <section className={`panel ${styles.section}`} aria-labelledby="asset-sources">
        <h2 id="asset-sources">Sources</h2>
        {asset.sources.length ? <ul className={styles.sources}>
          {asset.sources.map(({ domain, links, answers }) => <li key={domain}>
            <strong>{domain}</strong> · {links} {links === 1 ? "link" : "links"} in {answers} of {asset.quotes.length} naming {asset.quotes.length === 1 ? "answer" : "answers"}
          </li>)}
        </ul> : <p>No links were cited in the answers that named this asset.</p>}
      </section>
      <PriceMoves asset={asset} />
    </div>
  </Screen>;
}

const coverageReasons: Record<MissingCoverage, string> = {
  "not-available-on-tier": "Unavailable on the public tier",
  "not-returned": "GeckoTerminal did not return this value",
  "request-failed": "GeckoTerminal request failed",
  "rate-limited": "GeckoTerminal rate limit reached",
  "no-pools": "No pools reported",
};

const mintReasons: Record<MissingMint, string> = {
  "no-solana-mint": "No Solana mint listed by CoinGecko",
  "coin-not-found": "CoinGecko coin details not found",
  "not-available-on-tier": "CoinGecko coin details unavailable on the configured tier",
  "request-failed": "CoinGecko coin-details request failed",
  "rate-limited": "CoinGecko coin-details rate limit reached",
};

function showValue<T extends string | number | boolean>(field: CoverageValue<T>, format: (value: T) => ReactNode) {
  return field.reason === null ? format(field.value) : coverageReasons[field.reason];
}

function ageLabel(days: number) {
  if (days < 1) return "Under 1 day";
  const wholeDays = Math.floor(days);
  return `${formatNumber(wholeDays)} ${wholeDays === 1 ? "day" : "days"}`;
}

function showsSolanaCoverage({ id, market, questions }: AssetPageData) {
  return solanaCoverageApplies({ id, homeChain: market.homeChain },
    !!market.onchain || questions.some(q => q.id === "open-solana"));
}

function AssetHeader({ asset }: { asset: AssetPageData }) {
  const { market } = asset;
  return <section className={`panel ${styles.section} ${styles.market}`} aria-label="Market snapshot">
    <dl className={styles.marketStrip}>
      <div><dt className="label">Price</dt><dd>{formatUsd(market.priceUsd)}</dd></div>
      <div><dt className="label">Rank</dt><dd>{market.rank === null ? "Unavailable" : `#${formatNumber(market.rank)}`}</dd></div>
      <div><dt className="label">Prior 7-day move</dt><dd><PriceMove value={market.change7dPct} /></dd></div>
    </dl>
    {showsSolanaCoverage(asset) && <SolanaSummary market={market} />}
  </section>;
}

function SolanaSummary({ market }: { market: AssetPageData["market"] }) {
  const onchain = market.onchain;
  const metrics = onchain?.metrics;
  const flag = solanaLiquidityFlag(metrics);
  const age = onchain?.metrics && poolAge(onchain.metrics.poolCreatedAt, onchain.capturedAt);
  const mint = metrics?.mintAuthority.value ?? null;
  const freeze = metrics?.freezeAuthority.value ?? null;
  const honeypot = metrics?.honeypot.value ?? null;
  const allUnavailable = flag === "unchecked" && age?.days.value == null
    && mint === null && freeze === null && honeypot === null;
  const chips = [
    { label: flag === "thin" ? "Thin Solana liquidity" : flag === "unchecked" ? "Solana liquidity unchecked"
      : "Pool liquidity", amount: flag === null ? metrics?.liquidityUsd.value : null, warning: flag !== null },
    { label: age?.newPool ? "New pool" : age?.newPool === false && age.days.value !== null
      ? `Pool age · ${ageLabel(age.days.value)}` : "Pool age unknown", warning: age?.newPool === true },
    { label: mint === true ? "Mint authority reported" : mint === false ? "No mint authority reported" : "Mint authority unknown", warning: mint === true },
    { label: freeze === true ? "Freeze authority reported" : freeze === false ? "No freeze authority reported" : "Freeze authority unknown", warning: freeze === true },
    { label: honeypot === true ? "Honeypot flagged" : honeypot === false ? "No honeypot flag reported" : "Honeypot unknown", warning: honeypot === true },
  ];
  const chipList = <ul className="chips" role="list">
    {chips.map(({ label, amount, warning }) => <li className="chip" data-tone={warning ? "warning" : undefined} key={label}>
        {warning && <AlertTriangle className="icon" aria-hidden="true" />}
        {label}
      {amount != null && <> · <UsdAmount value={amount} /></>}
      </li>)}
    </ul>;
  return <div className={styles.solanaSummary}>
    <h2>Solana safety</h2>
    {allUnavailable ? <details>
      <summary className="disclosure-summary">Solana pool and token checks unavailable for this round</summary>
      {chipList}
    </details> : chipList}
  </div>;
}

function SolanaCoverage({ market }: { market: AssetPageData["market"] }) {
  const { onchain } = market;
  const metrics = onchain?.metrics;
  const flag = solanaLiquidityFlag(metrics);
  const age = onchain?.metrics && poolAge(onchain.metrics.poolCreatedAt, onchain.capturedAt);
  return <>
    <h3>Solana on-chain coverage</h3>
    {flag === "unchecked" && <p><strong>Solana liquidity unchecked.</strong></p>}
    {flag === "thin" && <p><strong>Thin Solana liquidity.</strong> The deepest reported pool is below <UsdAmount value={SOLANA_LIQUIDITY_FLOOR_USD} />.</p>}
    {!onchain && <p>No coverage captured for this round.</p>}
    {onchain?.mint.reason && <p>{mintReasons[onchain.mint.reason]}.</p>}
    {metrics && <dl className={styles.metrics}>
      <div><dt>Deepest reported pool liquidity</dt><dd>{showValue(metrics.liquidityUsd, value => <UsdAmount value={value} />)}</dd></div>
      <div><dt>24-hour volume in that pool</dt><dd>{showValue(metrics.volume24hUsd, value => <UsdAmount value={value} />)}</dd></div>
      <div><dt>Pools reported</dt><dd>{showValue(metrics.poolCount, formatNumber)}</dd></div>
      <div><dt>Reported holders</dt><dd>{showValue(metrics.holderCount, formatNumber)}</dd></div>
      {age && <div><dt>Pool age at capture</dt><dd>
        {showValue(age.days, ageLabel)}{age.newPool && " · New pool"}
      </dd></div>}
      <div><dt>Mint authority</dt><dd>{showValue(metrics.mintAuthority, reported =>
        reported ? "Mint authority reported" : "No mint authority reported")}</dd></div>
      <div><dt>Freeze authority</dt><dd>{showValue(metrics.freezeAuthority, reported =>
        reported ? "Freeze authority reported" : "No freeze authority reported")}</dd></div>
      <div><dt>Honeypot</dt><dd>{showValue(metrics.honeypot, flag =>
        flag === true ? "Honeypot flagged" : flag === false ? "No honeypot flag reported" : "Unknown")}</dd></div>
    </dl>}
    {metrics && metrics.poolList !== "complete" && metrics.poolCount.value !== null && <p className={styles.note}>
      {metrics.poolList === "capped" ? "Pool coverage reached the page limit."
        : metrics.poolList === "not-returned" ? "Some reported pools lack liquidity data."
        : coverageReasons[metrics.poolList] + "."}
      {" "}Additional or deeper pools may exist.
    </p>}
    {onchain && <p className={styles.note}>
      {metrics && <><a href="https://www.geckoterminal.com/">On-chain data provided by GeckoTerminal</a> ·{" "}</>}
      Captured <time dateTime={onchain.capturedAt}>{formatTime(onchain.capturedAt)}</time>
    </p>}
  </>;
}

function RealityCheck({ asset }: { asset: AssetPageData }) {
  const { market } = asset;
  return <section className={`panel ${styles.section}`} aria-labelledby="asset-market">
    <h2 id="asset-market">Reality check</h2>
    <dl className={styles.metrics}>
      <div><dt>Market cap</dt><dd><UsdAmount value={market.marketCapUsd} /></dd></div>
      <div><dt>24-hour volume</dt><dd><UsdAmount value={market.volumeUsd} /></dd></div>
    </dl>
    {market.solanaMint && <p>{market.homeChain && market.homeChain !== "solana" ? "Also on Solana" : "Solana mint"}{" "}
      <code>{market.solanaMint}</code>{market.onchain?.mint.source === "coin-details" && " · CoinGecko coin details at capture"}
    </p>}
    <p className={styles.note}>
      <a href="https://www.coingecko.com/en/api">Powered by CoinGecko</a> ·{" "}
      Snapshot <time dateTime={market.fetchedAt}>{formatTime(market.fetchedAt)}</time> ·{" "}
      <Link href={`/proof/#${market.roundId}`}>Round proof</Link>
    </p>
    {showsSolanaCoverage(asset) ? <SolanaCoverage market={market} />
      : market.onchain?.mint.reason && <p>{mintReasons[market.onchain.mint.reason]}.</p>}
  </section>;
}

function ReturnValue({ result, unit }: { result?: AssetReturn & { pending?: number }; unit: string }) {
  if (!result) return <>Unavailable</>;
  const label = result.status === "scored" ? formatPercent(result.value)
    : result.status === "pending" ? "Pending" : "Price unavailable";
  return <>{label}<small className={styles.sampleCount}>
    {result.count} {unit}{result.count === 1 ? "" : "s"} priced
    {result.pending !== undefined && ` · ${result.pending} pending`}
  </small></>;
}

function PriceMoves({ asset }: { asset: AssetPageData }) {
  const { afterMentions, majorityPicks } = asset;
  return <section className={`panel ${styles.section}`} aria-labelledby="asset-returns">
    <h2 id="asset-returns">Price moves after entry</h2>
    {afterMentions ? <>
      <p>Average USD price change across {afterMentions.mentions} open-question pick {afterMentions.mentions === 1 ? "mention" : "mentions"}.
        Each move starts at the first CoinGecko price at or after its round’s commit and ends at the first UTC daily close
        at least 1, 3 or 7 days after the commit.</p>
      <dl className={styles.metrics}>
        {horizons.map(days => <div key={days}><dt>{days} {days === 1 ? "day" : "days"}</dt><dd>
          <ReturnValue result={afterMentions.horizons.find(horizon => horizon.days === days)} unit="mention" />
        </dd></div>)}
      </dl>
    </> : <p>No open-question pick mentions have been scored yet.</p>}
    {majorityPicks.length > 0 && <>
      <h3 id="asset-majorities">Earlier majority picks</h3>
      <TableScroll labelId="asset-majorities">
        <table className={styles.table}>
          <caption className="visually-hidden">USD price change from each entry to its target daily close</caption>
          <thead><tr><th scope="col">Round and question</th><th scope="col">Model and picks</th>
            <th scope="col">Asked at</th><th scope="col">Entry at</th>
            {horizons.map(days => <th scope="col" key={days}>{days} {days === 1 ? "day" : "days"} · Daily close</th>)}</tr></thead>
          <tbody>{majorityPicks.map(pick => <tr key={JSON.stringify([pick.roundId, pick.memberId, pick.questionId])}>
            <th scope="row"><Link href={`/proof/#${pick.roundId}`}>{pick.roundId}</Link>
              <small className={styles.sampleCount}>{asset.questions.find(({ id }) => id === pick.questionId)?.text}</small>
            </th>
            <td>{pick.model}<small className={styles.sampleCount}>{pick.pickCount} picks in {pick.answerCount} answers</small></td>
            <td><OutcomePrice priceUsd={pick.start.priceUsd} at={pick.start.snapshotAt} /></td>
            <td>{pick.entry ? <OutcomePrice priceUsd={pick.entry.priceUsd} at={pick.entry.at} /> : "Pending"}</td>
            {pick.horizons.map(result => <td key={result.days}>
              <time dateTime={result.closeAt}>{formatTime(result.closeAt)}</time>
              <small className={styles.sampleCount}>{result.status === "scored" ? formatPercent(result.value)
                : result.status === "pending" ? "Pending" : "Price unavailable"}</small>
            </td>)}
          </tr>)}</tbody>
        </table>
      </TableScroll>
    </>}
    {afterMentions && <p className={styles.note}><a href="https://www.coingecko.com/">Powered by CoinGecko</a> · Returns assume the entry price could be traded.</p>}
  </section>;
}
