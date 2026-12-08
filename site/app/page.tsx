import { comparisonGap, comparisonText } from "../../src/core/round-comparison";
import { ComparisonSamples, FirstRoundPicks, TrackingNotes } from "../lib/comparison-notes";
import { FileCheck } from "lucide-react";
import Link from "next/link";
import { coverageText } from "../../src/core/answer-coverage";
import type { Attention } from "../../src/core/attention";
import { dailyCardFile, headlineSignals, homeQuestionLabels as questionLabels } from "../../src/core/home";
import type { HomeAsset, HomeBoard, HomeChange, HomeData } from "../../src/core/home";
import { todaysAnswer, todaysRead } from "../../src/core/home-read";
import { homeSubtitle } from "../../src/core/home-subtitle";
import manifest from "../.generated/home.json";
import { readAssetPayload } from "../lib/asset-data";
import { AssetLink, Attribution, BoardQuestionView, TrendChip } from "../lib/board-question";
import { HomeAnswer } from "../lib/home-answer";
import { HomeRecord } from "../lib/home-record";
import { HomeTabs } from "../lib/home-tabs";
import styles from "../lib/home.module.css";
import { JudgeWalkthrough } from "../lib/judge-walkthrough";
import { modelStyle } from "../lib/model-colour";
import { VerdictStamp } from "../lib/stonks-guy";
import { loadPanelData } from "../lib/panel-data";
import { signed } from "../lib/price-move";
import { QuestionLeaderBoxes } from "../lib/question-leaders";
import { homeShare, homeShareDescription, homeTitle } from "../lib/share-content";
import { shareMetadata, shareSiteName } from "../lib/share-metadata";
import { VerdictBasket } from "../lib/verdict-basket";
import { readVisibilityPayload } from "../lib/visibility-data";
import { EmptyState, Screen } from "./screen";

const home = manifest as HomeData;
export function generateMetadata() {
  return {
    ...shareMetadata("/", homeTitle, homeShareDescription(home), homeShare(home, readVisibilityPayload().attention)),
    title: { absolute: shareSiteName },
  };
}

function ProofChip({ round }: { round: NonNullable<HomeData["round"]> }) {
  return <Link className="chip proof-chip" href={`/proof/#${round.roundId}`}>
    <FileCheck className="icon" aria-hidden="true" />
    Round {round.sequence} · on the record{round.cluster === "devnet" ? " · devnet" : ""}
  </Link>;
}

function GainingAttention({ attention, round }: { attention: Attention; round: NonNullable<HomeData["round"]> }) {
  const { newlyNamed, rising } = attention.movers;
  const assets = new Map([...newlyNamed, ...rising].map(({ id, symbol }) => [id, symbol.toUpperCase()]));
  if (!assets.size) return null;
  return <section className={`panel ${styles.attentionStrip}`} aria-labelledby="gaining-attention">
    <h2 id="gaining-attention"><Link href="/visibility/#ai-attention-movers">Gaining AI attention</Link></h2>
    <p>{[...assets.values()].slice(0, 3).join(", ")}</p>
    {attention.comparison && <p>{comparisonText(round, attention.comparison.previous, attention.comparison.models)}</p>}
  </section>;
}

function RoundStats({ board, round }: { board: HomeBoard; round: NonNullable<HomeData["round"]> }) {
  const { index } = board;
  const minds = loadPanelData("minds");
  const answering = minds.status === "ready" && minds.data.roundId === round.roundId ? minds.data.coverage : null;
  return <section id="round-stats" className={styles.roundStats} aria-label="Round stats">
    <dl className={styles.statTiles}>
      {answering && <div className={`panel lift ${styles.stat}`}>
        <dt className="label">Models answering</dt>
        <dd><strong>{answering.activeMembers}</strong><span> of {answering.panelMembers} on the panel</span></dd>
      </div>}
      <div className={`panel lift ${styles.stat}`}>
        <dt className="label">Rounds on the record</dt>
        <dd><strong>{round.sequence}</strong></dd>
      </div>
    </dl>
    <p className={`${styles.note} ${styles.builderLinks}`}>
      <Link href="/visibility/">Builders: is your token on the AIs' radar?</Link>
      <Link href="/data/">Download the data (JSON, CSV)</Link>
    </p>
    <div className={styles.statsFoot}>
      <details className={styles.indexCoverage}>
        <summary className="disclosure-summary">Coverage and calculation</summary>
        <p className={styles.note}>
          Verdict calls · {coverageText(index.coverage)} · model-weighted
          {index.value !== null && ` · ${index.answers} with a stance across ${index.activeMembers} of ${board.members.length} models and ${index.assets} of ${index.basketSize} assets`}
          {index.refusals.of > 0 && ` · ${index.refusals.count} refusals in ${index.refusals.of} verdict answers with a reader result`}
          {index.change !== null && ` · ${signed(index.change)} points since ${board.previousRoundId} across matched verdicts`}
          {index.matchedSamples && ` · ${index.matchedSamples.before} to ${index.matchedSamples.after} analyzed answers${index.matchedSamples.smallSample ? " · Small sample" : ""}`}
          {round.sequence === 1 && " · First round, baseline for future comparisons"}
          {" · "}<Link href="/method/">Read the method</Link>
        </p>
      </details>
      <a className="chip" href={`/daily-cards/${dailyCardFile(round.roundId)}`} download>Daily card (SVG)</a>
    </div>
    {board.questions.some(question => question.rows.length > 0) && <Attribution />}
  </section>;
}

function Signals({ board, roundId }: { board: HomeBoard; roundId: string }) {
  const comparison = board.openComparison;
  if (!comparison) return null;
  return <section aria-labelledby="signals" className={styles.section}>
    <div className={styles.sectionHead}>
      <h2 id="signals">New and rising</h2>
      <p>Compared with {board.previousRoundId} · same model and question{board.previousRoundId && `. ${comparisonGap(roundId, board.previousRoundId)}`}</p>
    </div>
    <p className={styles.note}>Model-weighted change · each model counts equally</p>
    <p className={styles.note}>Matched open calls today · {coverageText(comparison.after)}<br />
      Previous round · {coverageText(comparison.before)}</p>
    {board.signals.some(signal => signal.kind === "first" || signal.kind === "rising") ? <ul role="list" className={styles.signals}>
      {headlineSignals(board.signals, 6).map(({ asset, current, prior, kind, change, smallSample }) => (
        <li className={`panel lift ${styles.signal}`} key={asset.id}>
          <div className={styles.signalTop}><AssetLink asset={asset} />
            <TrendChip trend={kind} /></div>
          <p>Picked in <strong>{current.count} of {current.of}</strong> analyzed answers</p>
          <p className={styles.note}>{signed(change * 100)} pp · previously {prior.count} of {prior.of}{smallSample && " · Small sample"}</p>
        </li>
      ))}
    </ul> : <p className={`panel ${styles.inset}`}>No new or rising picks in the available answers.</p>}
  </section>;
}

function Change({ change, board }: { change: HomeChange; board: HomeBoard }) {
  if (change.kind === "model") return <><span className="chip">Model updated</span>{" "}
    {board.members.find(member => member.id === change.memberId)?.label} moved from {change.before} to {change.after}.</>;
  if (change.kind === "verdict") return <><span className="chip">Flipped</span>{" "}
    {board.basket.find(item => item.questionId === change.questionId)?.text}{" "}
    <VerdictStamp band={change.before} /> → <VerdictStamp band={change.after} />
    {change.samples && ` · ${change.samples.before} to ${change.samples.after} analyzed answers${change.samples.smallSample ? " · Small sample" : ""}`}</>;
  const label = board.members.find(member => member.id === change.memberId)?.label;
  const assets = (names: HomeAsset[]) => names.map(asset => asset.name).join(", ");
  return <><span className="chip">Majority picks</span>{" "}
    {label} · {questionLabels[change.questionId] ?? board.questions.find(q => q.id === change.questionId)?.text ?? change.questionId}
    {change.added.length > 0 && ` · added ${assets(change.added)}`}
    {change.dropped.length > 0 && ` · dropped ${assets(change.dropped)}`}
    {change.before !== undefined && ` · ${change.before} to ${change.after} analyzed answers`}
    {change.smallSample && " · Small sample"}</>;
}

function Changes({ board, round }: { board: HomeBoard; round: NonNullable<HomeData["round"]> }) {
  const models = board.changes.filter(change => change.kind === "model");
  const items = [
    ...models.map((change, i) => <Change key={`model-${i}`} change={change} board={board} />),
    ...board.signals.map(({ asset, current, prior, change, kind, smallSample }) => (
      <span key={`move-${asset.id}`}><TrendChip trend={kind} /> {signed(change * 100)} pp ·{" "}
        <AssetLink asset={asset} /> · {prior.count} of {prior.of} → {current.count} of {current.of} analyzed open answers{smallSample && " · Small sample"}</span>
    )),
    ...board.changes.filter(change => change.kind !== "model").map((change, i) =>
      <Change key={`change-${i}`} change={change} board={board} />),
  ];
  return <section aria-labelledby="changes" className={styles.section}>
    <div className={styles.sectionHead}><h2 id="changes">Biggest changes</h2>
      {board.comparison ? <p>{comparisonText(round, board.comparison.previous, board.comparison.models)}</p>
        : board.previousRoundId && <p>Since {board.previousRoundId}</p>}
    </div>
    <div className={`panel ${styles.inset}`}>
      {board.comparison && <ComparisonSamples models={board.comparison.models} />}
      {items.length > 0 ? <ul className={styles.changes}>{items.slice(0, 5).map(item => <li key={item.key}>{item}</li>)}</ul>
        : <p>{board.openComparison ? "No changes recorded in the comparable answers."
          : board.previousRoundId ? "No matched open answers in the two rounds." : "The preceding round’s readings are unavailable."}</p>}
      {items.length > 5 && <details className={styles.more}><summary>Show all changes</summary>
        <ul className={styles.changes}>{items.slice(5).map(item => <li key={item.key}>{item}</li>)}</ul>
      </details>}
      {board.comparison && <>
        <FirstRoundPicks models={board.comparison.models} />
        <TrackingNotes {...board.comparison.tracking} />
      </>}
    </div>
  </section>;
}

function ModelDepth({ board }: { board: HomeBoard }) {
  return <section className={`panel ${styles.inset}`} aria-labelledby="depth">
    <h2 id="depth">How far down the list they go</h2>
    <p className={styles.note}>Picks outside CoinGecko’s top 100, among ranked picks.</p>
    <dl className={styles.depth}>{board.members.map(({ id, label, longTail, unread }) => <div key={id}>
      <dt><span className="model-label" style={modelStyle(id)}>{label}</span></dt>
      <dd>{longTail.share !== null && <meter className={styles.meter} value={longTail.share} style={modelStyle(id)} aria-label={`${label} long-tail picks`} />}
        {longTail.of ? `${longTail.count} of ${longTail.of} picks` : "No ranked picks"}
        {!!unread && ` · ${unread} unread`}</dd>
    </div>)}</dl>
    <Attribution />
  </section>;
}

export default function BoardPage() {
  const { round, board } = home;
  const { assets } = readAssetPayload();
  const { attention } = readVisibilityPayload();
  return <Screen section="/" title={<>What are models telling people to buy?</>}
    intro={<>{homeSubtitle(home)} <Link href="/method/">How it works</Link></>}
    introClassName={styles.subtitle}
    eyebrow={round && <time dateTime={round.committedAt}>
      Latest round · {round.committedAt.slice(0, 16).replace("T", " ")} UTC
    </time>}
    headingAside={round && <ProofChip round={round} />}>
    {!round ? <EmptyState mascot title="no answers yet. the machines are thinking." /> : board ? <>
      <HomeAnswer assets={todaysAnswer(home)?.assets ?? []} sentences={todaysRead(home)} board={board} />
      <QuestionLeaderBoxes board={board} />
    </> : <EmptyState mascot title="The latest round is on the record.">
      <p>Its readings are pending.</p>
    </EmptyState>}
    <JudgeWalkthrough roundId={round?.roundId} assets={assets} />
    {round && board && <div className={styles.boardDivider}>
      <h2 id="full-board">The full board</h2>
      <p>Every answer, count and change behind today's read.</p>
    </div>}
    <HomeRecord />
    {round && board && <>
      {attention.after?.roundId === round.roundId && <GainingAttention attention={attention} round={round} />}
      <RoundStats round={round} board={board} />
      <Signals board={board} roundId={round.roundId} />
      {board.previousRoundId && <Changes board={board} round={round} />}
      <section aria-labelledby="board" className={styles.section}>
        <div className={styles.sectionHead}><h2 id="board">Who said what</h2></div>
        {board.questions.length > 0 ? <HomeTabs questions={board.questions.map(question => ({
          id: question.id, label: questionLabels[question.id] ?? question.text,
          panel: <BoardQuestionView data={question} models={board.members} prior={board.previousRoundId} roundId={round.roundId} />,
        }))} /> : <p className={`panel ${styles.inset}`}>No open questions in this round.</p>}
      </section>
      <ModelDepth board={board} />
      {board.basket.length > 0 && <VerdictBasket board={board} assets={assets} />}
    </>}
  </Screen>;
}
