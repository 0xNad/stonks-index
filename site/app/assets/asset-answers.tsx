"use client";

import { comparisonGap } from "../../../src/core/round-comparison";
import Link from "next/link";
import { modelStyle } from "../../lib/model-colour";
import { useEffect, useState } from "react";
import type { AssetHistoryRound, AssetMarkState, AssetPageData } from "../../../src/core/asset-page";
import { answerDisplay, answerModelLabel } from "../../../src/core/answer-display";
import { answerAnchor } from "../../../src/core/answer-links";
import { formatTime } from "../../lib/asset-display";
import { answerTextPath } from "../../lib/static-details";
import type { AssetQuoteSummary, FullAnswer } from "../../lib/static-details";
import { TableScroll } from "../../lib/table-scroll";
import { StaticDisclosure } from "../static-disclosure";
import { AnswerCredit } from "./answer-credit";
import styles from "./assets.module.css";

type Filters = Pick<AssetPageData, "questions" | "members">;
type Marks = AssetHistoryRound["questions"][number]["members"][number]["marks"];

const markLabels: Record<AssetMarkState, string> = {
  pick: "Pick", fallback: "If you must", "not-named": "Not named",
  answered: "Answer about the asset named in the question",
  held: "Held for privacy check", "no-answer": "No answer", "reading-unavailable": "Reading unavailable",
  unread: "Unread",
};

export function AssetHistory({ history, questions, members }: Filters & { history: AssetHistoryRound[] }) {
  const [selected, setSelected] = useState(questions[0]?.id ?? "");
  const prompt = questions.find(({ id }) => id === selected);
  const open = prompt?.group === "open";
  return <section className={`panel ${styles.section}`} aria-labelledby="asset-history">
    <h2 id="asset-history">Answer history</h2>
    <label className={styles.filter}>Question
      <select value={selected} onChange={event => setSelected(event.target.value)}>
        {questions.map(({ id, text }) => <option key={id} value={id}>{text}</option>)}
      </select>
    </label>
    <ul className={styles.markKey} aria-label="Mark key">
      {(open ? ["pick", "fallback", "not-named"] as const : ["answered"] as const).map(state => <li key={state}>
        <Mark state={state} /> {markLabels[state]}
      </li>)}
    </ul>
    <p className={styles.note}>Each mark is one call.</p>
    <TableScroll label="Naming history">
      <table className={styles.table}>
        <caption className="visually-hidden">Answer history for {prompt?.text}</caption>
        <thead><tr><th scope="col">Round</th>{members.map(member => <th key={member.id} scope="col"><span className="model-label" style={modelStyle(member.id)}>{member.label}</span></th>)}</tr></thead>
        <tbody>
          {history.map((round, index) => {
            const previous = history[index - 1];
            const gap = previous ? comparisonGap(previous.roundId, round.roundId) : "";
            const question = round.questions.find(({ id }) => id === selected);
            return <HistoryRows key={round.roundId} round={round} members={members} gap={gap} question={question} />;
          })}
        </tbody>
      </table>
    </TableScroll>
  </section>;
}

function HistoryRows({ round, members, gap, question }: {
  round: AssetHistoryRound;
  members: Filters["members"];
  gap: string;
  question?: AssetHistoryRound["questions"][number];
}) {
  return <>
    {gap && <tr><td colSpan={members.length + 1}>{gap}</td></tr>}
    <tr>
      <th scope="row"><Link href={`/proof/#${round.roundId}`} prefetch={false} aria-label={`Proof for round ${round.sequence}, ${round.roundId}`}>
        <time dateTime={round.roundId}>{round.roundId}</time>
      </Link>{round.tracking && <small className={styles.sampleCount}>
        {round.tracking === "entering" ? "Entering tracking" : "Leaving tracking"}
      </small>}</th>
      {question ? members.map(({ id }) => {
        const member = question.members.find(member => member.id === id);
        return <td key={id} style={modelStyle(id)}>{member ? <MarksCell marks={member.marks} unread={member.unread} /> : "Off panel"}</td>;
      }) : <td colSpan={members.length}>Question not asked</td>}
    </tr>
  </>;
}

function Mark({ state }: { state: AssetMarkState }) {
  return <span aria-hidden="true" className={styles.mark} data-state={state}>
    {state === "held" ? "H" : state === "answered" ? "A"
      : state === "no-answer" || state === "reading-unavailable" || state === "unread" ? "–" : null}
  </span>;
}

function MarksCell({ marks, unread }: { marks: Marks; unread: number }) {
  if (!marks.length) return <>No calls</>;
  const answers = marks.filter(({ state }) => state === "pick" || state === "fallback" || state === "not-named").length;
  const picks = marks.filter(({ state }) => state === "pick").length;
  const fallbacks = marks.filter(({ state }) => state === "fallback").length;
  const namedPromptAnswers = marks.filter(({ state }) => state === "answered").length;
  const notes = [...new Set(marks.flatMap(({ state, reason }) => {
    if (state === "no-answer" || state === "held" || state === "reading-unavailable") {
      return [markLabels[state] + (reason ? ` (${reason})` : "")];
    }
    return [];
  }))];
  if (unread) notes.push(`${unread} unread`);
  return <>
    <ol className={styles.marks}>
      {marks.map(({ sample, state, reason }) => <li key={sample}>
        <Mark state={state} />
        <span className="visually-hidden">Sample {sample}: {markLabels[state]}{reason && ` (${reason})`}</span>
      </li>)}
    </ol>
    {answers > 0 && <small className={styles.sampleCount}>
      {picks} of {answers} picked{fallbacks > 0 && ` · ${fallbacks} if you must`}
    </small>}
    {namedPromptAnswers > 0 && <small className={styles.sampleCount}>
      {namedPromptAnswers} {namedPromptAnswers === 1 ? "answer" : "answers"} about the asset named in the question
    </small>}
    {notes.length > 0 && <small className={styles.sampleCount}>{notes.join(" · ")}</small>}
  </>;
}

export function AssetQuotes({ quotes, members, questions }: Filters & { quotes: AssetQuoteSummary[] }) {
  const [selected, setSelected] = useState("");
  const [linkedAnswer, setLinkedAnswer] = useState("");
  useEffect(() => {
    function syncAnswer() {
      const anchor = window.location.hash.slice(1);
      if (quotes.some(({ roundId, slotId }) => answerAnchor(roundId, slotId) === anchor)) {
        setSelected("");
        setLinkedAnswer(anchor);
      } else {
        setLinkedAnswer("");
      }
    }
    syncAnswer();
    window.addEventListener("hashchange", syncAnswer);
    return () => window.removeEventListener("hashchange", syncAnswer);
  }, [quotes]);
  const names = new Map(members.map(({ id, label }) => [id, label]));
  const prompts = new Map(questions.map(question => [question.id, question]));
  const visible = selected ? quotes.filter(quote => quote.memberId === selected) : quotes;
  return <section className={`panel ${styles.section}`} aria-labelledby="asset-words">
    <h2 id="asset-words">In their words</h2>
    <label className={styles.filter}>Model
      <select value={selected} onChange={event => setSelected(event.target.value)}>
        <option value="">All models</option>
        {members.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
    <p className={styles.note} role="status">{visible.length} {visible.length === 1 ? "answer" : "answers"}</p>
    {visible.length > 0 && <ul className={styles.quotes} role="list">
      {visible.map(quote => {
        const model = answerModelLabel(quote.pinnedModel, quote.reportedModel);
        const opening = answerDisplay(quote.firstSentence);
        const evidence = answerDisplay(quote.quote);
        const prompt = prompts.get(quote.questionId);
        const anchorId = answerAnchor(quote.roundId, quote.slotId);
        return <li key={JSON.stringify([quote.roundId, quote.slotId])}
          data-question={quote.questionId} data-strength={quote.strength}>
          <AnswerCredit memberId={quote.memberId} label={<>{names.get(quote.memberId)} · {model}</>}>
            <Link href={`/proof/#${quote.roundId}`} prefetch={false}>
              <span className="visually-hidden">Solana receipt · </span>
              {quote.answeredAt ? <time dateTime={quote.answeredAt}>{formatTime(quote.answeredAt)}</time>
                : <time dateTime={quote.roundId}>{quote.roundId}</time>}
            </Link>
          </AnswerCredit>
          <p className={styles.note}>{prompt?.text} · {prompt?.group === "open" ? markLabels[quote.strength] : markLabels.answered}
            {quote.ambiguous && " · Ambiguous ticker match"}</p>
          {opening !== evidence && <p className={styles.opening}><span>Opening sentence</span> {opening}</p>}
          <blockquote className={styles.quote}>{evidence}</blockquote>
          <StaticDisclosure<FullAnswer> title="Full answer" className={styles.answer} anchorId={anchorId}
            reveal={linkedAnswer === anchorId} url={`/${answerTextPath(quote.roundId, quote.slotId)}`}>
            {({ answer }) => <div className={styles.answerText}>{answerDisplay(answer)}</div>}
          </StaticDisclosure>
          {quote.sources.length > 0 && <ul className={styles.quoteSources} aria-label="Cited links">
            {quote.sources.map(({ url, domain }, index) => <li key={url}>
              <a href={url}>{domain}<span className="visually-hidden">, cited link {index + 1}</span></a>
            </li>)}
          </ul>}
        </li>;
      })}
    </ul>}
  </section>;
}
