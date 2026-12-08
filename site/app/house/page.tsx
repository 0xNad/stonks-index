import Link from "next/link";
import { answerDisplay } from "../../../src/core/answer-display";
import manifest from "../../.generated/house.json";
import { houseQuestion } from "../../lib/house-data";
import type { HouseRound } from "../../lib/house-data";
import { modelStyle } from "../../lib/model-colour";
import { editorialMetadata } from "../../lib/share-metadata";
import { Screen } from "../screen";

export const metadata = editorialMetadata("/house/");

const rounds = (manifest as HouseRound[]).filter(round => round.slots.length > 0);

export default function HousePage() {
  return <Screen title="House question" intro="Unscored">
    <article className="editorial">
      <section>
        <h2>{houseQuestion}</h2>
        <p>Built by members of the STONKS community. STONKS and STNK are excluded from the index,
          the board’s scores and the record. Read the <Link href="/method/#disclosure">disclosure</Link>.</p>
        {rounds.length === 0 && <p>No committed house answers yet.</p>}
      </section>
      {rounds.map(({ roundId, sequence, slots }) => <section key={roundId}>
        <h2>Round {sequence} · <time dateTime={roundId}>{roundId}</time></h2>
        <p><Link href={`/proof/#${roundId}`}>Verify round {sequence}</Link></p>
        <ul className="house-answers">
          {slots.map(({ id, member, sample, answer, held }) => <li key={id}>
            {answer ? <figure>
              <figcaption><span className="model-label" style={modelStyle(member)}>{answer.model}</span> · AI-generated · Sample {sample}</figcaption>
              <blockquote className="house-quote">{answerDisplay(answer.text)}</blockquote>
              {member === "grok" && <p>Written with Grok.</p>}
            </figure> : <p>{member} · Sample {sample} · {held ? "Held for a privacy check" : "No answer"}</p>}
          </li>)}
        </ul>
      </section>)}
    </article>
  </Screen>;
}
