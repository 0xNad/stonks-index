import { answerPath } from "../../src/core/answer-links";
import type { AssetPageData } from "../../src/core/asset-page";
import { demoDurationSeconds } from "../../src/core/demo-tour";
import type { Proof } from "../../src/core/types";
import proofs from "../.generated/proofs.json";
import styles from "./home.module.css";

const demoDuration = `${Math.floor(demoDurationSeconds / 60)}:${String(demoDurationSeconds % 60).padStart(2, "0")}`;

function walkthroughPick(assets: AssetPageData[], receipts: Proof[]) {
  const picks = assets.flatMap(asset => asset.quotes
    .filter(quote => quote.strength === "pick"
      && asset.questions.some(({ id, group }) => id === quote.questionId && group === "open"))
    .map(quote => ({ asset, quote })));
  for (const receipt of receipts) {
    const roundPicks = picks.filter(({ quote }) => quote.roundId === receipt.roundId);
    const pick = roundPicks.find(({ asset, quote }) => asset.id === "jupiter-exchange-solana"
      && quote.questionId === "open-solana" && quote.memberId === "gpt") ?? roundPicks[0];
    if (pick) return { ...pick, receipt };
  }
}

export function JudgeWalkthrough({ roundId, assets }: { roundId?: string; assets: AssetPageData[] }) {
  const receipts = proofs as Proof[];
  const pick = walkthroughPick(assets, receipts);
  const receipt = pick?.receipt ?? receipts.find(proof => proof.roundId === roundId);
  const model = pick?.asset.members.find(({ id }) => id === pick.quote.memberId)?.label;

  return <section className={styles.walkthrough} aria-labelledby="judge-walkthrough">
    <div className={styles.walkthroughHead}>
      <h2 id="judge-walkthrough">New here? 3 minutes</h2>
      <a href="/demo/stonks-index-demo.mp4">{`Watch the demo (${demoDuration})`}</a>
    </div>
    <ol>
      <li>{pick ? <a href={answerPath(pick.quote.roundId, pick.quote.slotId, pick.asset.id)}>
        {model ? `Read ${model}’s ${pick.asset.name} pick` : `Read the ${pick.asset.name} pick`}
        {pick.quote.roundId !== roundId && <> from <time dateTime={pick.quote.roundId}>{pick.quote.roundId}</time></>}
      </a> : <a href="/assets/">Browse asset answers</a>}</li>
      <li>{receipt ? <a href={`/proof/#${receipt.roundId}`}>Check the Solana receipt</a>
        : <a href="/proof/">Browse Solana receipts</a>}</li>
      <li><a href="/data/">Download CSVs and get the feeds</a></li>
    </ol>
  </section>;
}
