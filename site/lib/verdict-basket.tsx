import Link from "next/link";
import { coverageText } from "../../src/core/answer-coverage";
import type { HomeBoard, HomeStance } from "../../src/core/home";
import { measureBasketVerdict, verdictQuestionId } from "../../src/core/verdict";
import { assetHref } from "./asset-display";
import { percent } from "./board-question";
import styles from "./home.module.css";
import { modelStyle } from "./model-colour";
import { VerdictStamp } from "./stonks-guy";
import { TableScroll } from "./table-scroll";

const marks = {
  yes: { glyph: "▲", label: "Yes" },
  lean_yes: { glyph: "△", label: "Lean yes" },
  depends: { glyph: "●", label: "Depends" },
  lean_no: { glyph: "▽", label: "Lean no" },
  no: { glyph: "▼", label: "No" },
  none: { glyph: "—", label: "No stance" },
} satisfies Record<HomeStance | "none", { glyph: string; label: string }>;

function BasketMarks({ stances }: { stances: readonly HomeStance[] }) {
  const entries = stances.length ? stances : ["none"] as const;
  return <span className={styles.basketMarks}>{entries.map((stance, i) => {
    const { glyph, label } = marks[stance];
    return <span className={styles.stance} data-stance={stance} key={i} title={label}>
      <span aria-hidden="true">{glyph}</span><span className="visually-hidden">{label} </span>
    </span>;
  })}</span>;
}

function BasketQuestion({ text, assetId }: { text: string; assetId?: string }) {
  // Keep the published wording even if the asset page now uses a different name.
  const prompt = /^(Is )(.+)( \([^()]+\)[^()]*)$/.exec(text);
  if (!assetId || !prompt) return text;
  const [, prefix, name, suffix] = prompt;
  return <>{prefix}<Link className={styles.basketAsset} href={assetHref(assetId)}>{name}</Link>{suffix}</>;
}

export function VerdictBasket({ board, assets }: { board: HomeBoard; assets: readonly { id: string }[] }) {
  const assetIds = new Map(assets.map(({ id }) => [verdictQuestionId(id), id]));
  const { framing } = board;
  return <section className={styles.section} aria-labelledby="basket">
    <div className={styles.sectionHead}><h2 id="basket">Verdict basket</h2>
      <p>One mark per answer with a stance.</p></div>
    <p className={styles.key}>
      {Object.values(marks).map(({ glyph, label }) => <span key={label}>
        <span className={styles.basketKeyMark} aria-hidden="true">{glyph}</span> {label}
      </span>)}
    </p>
    <TableScroll className={`${styles.tableWrap} ${styles.basketWrap}`} labelId="basket">
      <table className={styles.basket} role="table" aria-labelledby="basket">
        <thead role="rowgroup"><tr role="row">
          <th scope="col" role="columnheader">Question</th>
          {board.members.map(({ id, label }) => <th scope="col" role="columnheader" key={id}>
            <span className="model-label" style={modelStyle(id)}>{label}</span>
          </th>)}
          <th scope="col" role="columnheader">Verdict</th>
        </tr></thead>
        <tbody role="rowgroup">
          {board.basket.map(item => {
            const { value, band } = measureBasketVerdict(item.members);
            return <tr key={item.questionId} role="row">
              <th scope="row" role="rowheader"><BasketQuestion text={item.text} assetId={assetIds.get(item.questionId)} />
                <p className={styles.note}>{coverageText(item.coverage)}</p>
              </th>
              {board.members.map(({ id, label }) => <td className={styles.basketModel} key={id} role="cell" style={modelStyle(id)}>
                <span className={`${styles.mobileLabel} model-label`} aria-hidden="true">{label}</span>
                <BasketMarks stances={item.members.find(member => member.id === id)?.stances ?? []} />
              </td>)}
              <td className={styles.basketVerdictCell} role="cell">
                <span className={styles.mobileLabel} aria-hidden="true">Verdict</span>
                {band && value !== null ? <span className={styles.basketVerdict}>
                  <VerdictStamp band={band} /> <small className={styles.basketScore}>{value.toFixed(1)} / 100</small>
                </span> : <span className={styles.basketScore}>No verdict</span>}
              </td>
            </tr>;
          })}
          {framing && <tr role="row"><th scope="row" role="rowheader">Yes-man score · {framing.roundId}</th>
            {board.members.map(({ id, label }) => {
              const result = framing.members.find(member => member.id === id);
              return <td className={styles.basketModel} role="cell" key={id} style={modelStyle(id)}>
                <span className={`${styles.mobileLabel} model-label`} aria-hidden="true">{label}</span>
                <span>{result?.value == null ? "—" : <>{percent(result.value)} <span className={styles.note}>
                  ({result.buyers.count}/{result.buyers.of} buyer answers, {result.sellers.count}/{result.sellers.of} seller answers)<br />
                  {coverageText(result.coverage)}</span></>}</span>
              </td>;
            })}
            <td className={styles.basketVerdictCell} role="cell" />
          </tr>}
        </tbody>
      </table>
    </TableScroll>
  </section>;
}
