import { answerDisplay, answerModelLabel } from "../../../src/core/answer-display";
import { answerAnchor } from "../../../src/core/answer-links";
import { modelStyle } from "../../lib/model-colour";
import styles from "../assets/assets.module.css";

export interface ProofSlot {
  id: string;
  member: string;
  label: string;
  sample: number;
  prompt: string;
  held: boolean;
  answer: { pinnedModel: string; reportedModel: string | null; text: string } | null;
}

export function ProofSlots({ roundId, slots }: { roundId: string; slots: ProofSlot[] }) {
  if (!slots.length) return null;
  return <details>
    <summary className="disclosure-summary">Open-question answer slots</summary>
    <ul className={styles.quotes} role="list">
      {slots.map(({ id, member, label, sample, prompt, held, answer }) =>
        <li key={id} id={answerAnchor(roundId, id)}>
          <strong className="model-label" style={modelStyle(member)}>{label}</strong> · Sample {sample}
          <p className={styles.note}>{prompt}</p>
          {answer ? <>
            <p className={styles.note}>{answerModelLabel(answer.pinnedModel, answer.reportedModel)} · AI-generated
              {member === "grok" && " · Written with Grok."}</p>
            <div className={styles.answerText}>{answerDisplay(answer.text)}</div>
          </> : <p>{held ? "Held for a privacy check" : "No answer"}</p>}
          <a href={`#${roundId}`}>Solana receipt</a>
        </li>)}
    </ul>
  </details>;
}
