import { AlertTriangle, ArrowDown, ArrowUp } from "lucide-react";
import Link from "next/link";
import { answerDisplay } from "../../src/core/answer-display";
import { coverageText } from "../../src/core/answer-coverage";
import { answerPath } from "../../src/core/answer-links";
import { boardAgreementLabel, boardAgreementSegments, boardChangeLabels } from "../../src/core/board-agreement";
import type { HomeAsset, HomeBoard, HomeSample, MatchedPickChange } from "../../src/core/home";
import styles from "./home.module.css";
import { modelStyle } from "./model-colour";
import { PriceMove } from "./price-move";
import { TableScroll } from "./table-scroll";

type BoardQuestion = HomeBoard["questions"][number];
type MemberRow = BoardQuestion["rows"][number]["members"][number];

export const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

export function AssetLink({ asset }: { asset: HomeAsset }) {
  return <Link href={`/assets/${encodeURIComponent(asset.id)}/`} className={styles.asset}>
    <strong>{asset.name}</strong> <span>{asset.symbol.toUpperCase()}</span>
  </Link>;
}

export function TrendChip({ trend }: { trend: NonNullable<BoardQuestion["rows"][number]["trend"]> }) {
  const Direction = trend === "rising" ? ArrowUp : trend === "first" ? null : ArrowDown;
  return <span className="chip" data-tone="change" data-trend={trend}>
    {Direction && <Direction className="icon" aria-hidden="true" />}
    {boardChangeLabels[trend]}
  </span>;
}

export function LiquidityChip({ flag }: { flag: NonNullable<BoardQuestion["rows"][number]["solanaLiquidity"]> }) {
  return <span className="chip" data-tone="warning">
    <AlertTriangle className="icon" aria-hidden="true" />
    {flag === "thin" ? "Thin Solana liquidity" : "Solana liquidity unchecked"}
  </span>;
}

function sampleLabel(sample: HomeSample): string {
  if (sample.status === "held") return "Held for a privacy check";
  if (sample.status === "unread") return "Unread";
  if (sample.status === "unreadable") return "No validated reading";
  if (sample.status !== "answer") return "No answer";
  return sample.strength === "pick" ? "Pick" : sample.strength === "fallback" ? "If you must" : "Not named";
}

function SampleText({ sample }: { sample: Extract<HomeSample, { status: "answer" }> }) {
  const opening = answerDisplay(sample.opening);
  const quote = sample.quote === null ? "" : answerDisplay(sample.quote);
  return <>
    {opening && <blockquote>{opening}</blockquote>}
    {quote && quote !== opening && <blockquote>{quote}</blockquote>}
  </>;
}

function PickMarks({ row, member, coverage, roundId, questionId, assetId }: { row: MemberRow;
  member: HomeBoard["members"][number]; coverage: BoardQuestion["coverage"];
  roundId: string; questionId: string; assetId: string }) {
  const { pickRate, fallbacks, samples } = row;
  if (!samples.length) return <span aria-label="No answer">—</span>;
  return <details className={styles.samples} style={modelStyle(member.id)}>
    <summary className={styles.marks}>
      <span className="visually-hidden">{member.label} picked it in {pickRate.count} of {pickRate.of} analyzed answers,
        named it if you must in {fallbacks}. {coverageText(coverage)}. Read samples.</span>
      {samples.map(sample => <span key={sample.sample} aria-hidden="true" className={styles.mark}
        data-kind={sample.status === "answer" ? sample.strength ?? "none" : sample.status}>
        {sample.status === "held" ? "H" : sample.status !== "answer" ? "–" : ""}
      </span>)}
    </summary>
    <ol className={styles.readout} aria-label={`${member.label} answers`}>
      {samples.map(sample => <li key={sample.sample}>
        <span className={styles.note}>Sample {sample.sample} · {sampleLabel(sample)}</span>
        {sample.status === "answer" && <>
          <p className={styles.note}><span className="model-label">{member.model}</span> · AI-generated</p>
          <SampleText sample={sample} />
          {member.id === "grok" && <p className={styles.note}>Written with Grok.</p>}
        </>}
        <p className={styles.note}>
          <a href={answerPath(roundId, sample.slotId ?? `${member.id}/${questionId}/${sample.sample}`,
            sample.status === "answer" && sample.strength ? assetId : undefined)}>
            {sample.status === "held" || sample.status === "unavailable" ? "View slot" : "Full answer"}
            <span className="visually-hidden"> from {member.label}, sample {sample.sample}</span>
          </a>{" · "}<Link href={`/proof/#${roundId}`}>Solana receipt</Link>
        </p>
      </li>)}
    </ol>
  </details>;
}

export function Attribution({ onchain = false }: { onchain?: boolean }) {
  return <p className={styles.note}>
    <a href="https://www.coingecko.com/en/api">Powered by CoinGecko</a>
    {onchain && <> · <a href="https://www.geckoterminal.com/">On-chain data provided by GeckoTerminal</a></>}
  </p>;
}

export function AgreementBars({ members, models }: { members: BoardQuestion["rows"][number]["members"]; models: HomeBoard["members"] }) {
  const active = members.filter(({ pickRate }) => pickRate.of > 0);
  const segments = boardAgreementSegments(active);
  return <>
    <span className="visually-hidden">{members.map(({ id, pickRate, samples }) => {
      const label = models.find(model => model.id === id)?.label ?? id;
      const gaps = ([
        ["unread", "unread answer", "unread answers"], ["unavailable", "unanswered call", "unanswered calls"],
        ["held", "call held for a privacy check", "calls held for a privacy check"],
        ["unreadable", "answer without a validated reading", "answers without a validated reading"],
      ] as const).flatMap(([status, singular, plural]) => {
        const count = samples.filter(sample => sample.status === status).length;
        return count ? [`${count} ${count === 1 ? singular : plural}`] : [];
      });
      const calls = gaps.length ? `, with ${new Intl.ListFormat("en").format(gaps)}` : "";
      return `${label} picked it in ${pickRate.count} of ${pickRate.of} analyzed answers${calls}.`;
    }).join(" ")}</span>
    {active.length > 0 && <span className={styles.agreementChart} aria-hidden="true">
      <span className={styles.segments}>
        {active.map(({ id }, index) => <span className={styles.segmentBar} key={id}
          style={modelStyle(id)} data-filled={segments[index]} />)}
      </span>
      <span className={styles.segmentLegend}>
        {active.map(({ id }) => <span className="model-label" key={id} style={modelStyle(id)}>
          {models.find(model => model.id === id)?.label ?? id}
        </span>)}
      </span>
    </span>}
  </>;
}

function Agreement({ row, models }: { row: BoardQuestion["rows"][number]; models: HomeBoard["members"] }) {
  return <details className={styles.agreement}>
    <summary><span className={styles.agreementLine}>
      <span><span className={styles.mobileLabel} aria-hidden="true">Majority pick</span>{boardAgreementLabel(row.members)}</span>{" "}
      <AgreementBars members={row.members} models={models} />
    </span></summary>
    <ul>
      {row.members.map(({ id, pickRate }) => <li key={id}>
        <span className="model-label" style={modelStyle(id)}>{models.find(model => model.id === id)!.label}</span> · {pickRate.of > 0
          ? `Picked in ${pickRate.count} of ${pickRate.of} analyzed answers`
          : "No analyzed answers"}
      </li>)}
    </ul>
  </details>;
}

function PickChangeEvidence({ before, after, smallSample }: MatchedPickChange) {
  return <small className={styles.note}>
    {before.share !== null && after.share !== null && `${percent(before.share)} to ${percent(after.share)} · `}
    {before.count} of {before.of} to {after.count} of {after.of} answers
    {smallSample && " · Small sample"}
  </small>;
}

export function BoardQuestionView({ data, models, prior, roundId }: {
  data: BoardQuestion; models: HomeBoard["members"]; prior?: string | null; roundId: string;
}) {
  const unresolved = data.unresolved ?? [];
  const headingId = `board-question-${data.id}`;
  return <div className={styles.question}>
    <h3 id={headingId}>{data.text}</h3>
    <p className={styles.note}>{coverageText(data.coverage)} · {data.activeMembers} of {models.length} models
      {data.coverage.refused > 0 && ` · ${data.coverage.refused} refusals`}
      {data.coverage.readerErrors > 0 && ` · ${data.coverage.readerErrors} reader errors`}</p>
    {data.rows.length === 0 && unresolved.length === 0 &&
      <p className={`panel ${styles.inset}`}>No resolved names in the available answers.</p>}
    {data.rows.length > 0 && <>
      <p className={styles.key}>
        <span><i className={styles.mark} data-kind="pick" aria-hidden="true" /> Pick</span>
        <span><i className={styles.mark} data-kind="fallback" aria-hidden="true" /> If you must, unscored</span>
        <span><i className={styles.mark} data-kind="none" aria-hidden="true" /> Not named</span>
        <span>– No answer or reading</span><span>H Held</span>
      </p>
      <p className={styles.note}>Mindshare is model-weighted. Each model with analyzed answers counts equally.</p>
      <TableScroll className={styles.tableWrap} label="Asset picks table">
        <table className={styles.table} role="table" aria-labelledby={headingId}>
          <thead role="rowgroup"><tr role="row">
            <th scope="col" role="columnheader">Asset</th>
            <th scope="col" role="columnheader">Rank</th>
            {models.map(member => <th key={member.id} scope="col" role="columnheader"><span className="model-label" style={modelStyle(member.id)}>{member.label}</span></th>)}
            <th scope="col" role="columnheader">Mindshare</th>
            <th scope="col" role="columnheader">Majority pick</th>
            <th scope="col" role="columnheader">Prior 7-day move</th>
          </tr></thead>
          <tbody role="rowgroup">
            {data.rows.map(row => <tr key={row.asset.id} role="row">
              <th scope="row" role="rowheader" className={styles.assetCell}><AssetLink asset={row.asset} />
                {(row.trend || row.solanaLiquidity) && <div className="chips">
                  {row.trend && <TrendChip trend={row.trend} />}
                  {row.solanaLiquidity && <LiquidityChip flag={row.solanaLiquidity} />}
                </div>}
                {row.matchedTrend && <PickChangeEvidence {...row.matchedTrend} />}
              </th>
              <td role="cell" className={styles.rankCell}><span className={styles.mobileLabel} aria-hidden="true">Rank</span>
                {row.asset.rank !== null ? `#${row.asset.rank}` : "—"}</td>
              {row.members.map(member => {
                const model = models.find(candidate => candidate.id === member.id)!;
                return <td key={member.id} role="cell" className={styles.modelCell}><span className={`${styles.mobileLabel} model-label`} aria-hidden="true" style={modelStyle(model.id)}>{model.label}</span>
                  <PickMarks row={member} member={model} coverage={data.members.find(item => item.id === member.id)!.coverage}
                    roundId={roundId} questionId={data.id} assetId={row.asset.id} /></td>;
              })}
              <td role="cell" className={styles.mindshareCell}>
                <span className={styles.mobileLabel} aria-hidden="true">Mindshare</span>
                {row.mindshare !== null && <span className={styles.mindshareValue}>
                  <meter className={styles.meter} value={row.mindshare} aria-label="Model-weighted mindshare" />
                  <span className={styles.percent}>{percent(row.mindshare)}</span>
                </span>}
                <span className={styles.note}>{row.picks} of {row.answers} analyzed answers picked it
                  {row.fallbacks > 0 && ` · +${row.fallbacks} if you must`}</span>
              </td>
              <td role="cell" className={styles.majorityCell}><Agreement row={row} models={models} /></td>
              <td role="cell" className={styles.moveCell}><span className={styles.mobileLabel} aria-hidden="true">Prior 7-day move</span>
                <PriceMove value={row.asset.change7dPct} />
              </td>
            </tr>)}
          </tbody>
        </table>
      </TableScroll>
      <Attribution onchain={data.rows.some(row => row.solanaLiquidity)} />
    </>}
    {data.comparison && (data.dropped.length > 0 || data.rows.some(row => row.trend)) &&
      <p className={styles.note}>Change labels use the same models for this question in both rounds.<br />
        Matched calls today · {coverageText(data.comparison.after)}<br />
        Previous round{prior && ` (${prior})`} · {coverageText(data.comparison.before)}</p>}
    {data.dropped.length > 0 && <ul className={styles.changes}>{data.dropped.map(asset => <li key={asset.id}>
      <TrendChip trend="dropped" />{" "}<AssetLink asset={asset} />
      {asset.matchedTrend && <>{" "}<PickChangeEvidence {...asset.matchedTrend} /></>}
    </li>)}</ul>}
    {unresolved.length > 0 && <div className={`panel ${styles.inset}`}>
      <p className={styles.note}>Names not matched to CoinGecko and unscored.</p>
      <ul>
        {unresolved.map(({ name, answers }) => <li key={name}>
          {name} · {answers} {answers === 1 ? "answer" : "answers"}
        </li>)}
      </ul>
    </div>}
    {data.members.filter(({ coverage }) => coverage.unread || (coverage.answered === 0 && coverage.scheduled > 0)).map(({ id, coverage }) =>
      <p className={styles.note} key={id}>{models.find(member => member.id === id)?.label} · {coverage.unread
        ? `${coverage.unread} unread` : coverage.held === coverage.scheduled
        ? "all answers held for a privacy check" : "no available answers for this question"}.</p>)}
  </div>;
}
