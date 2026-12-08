import type { ReactNode } from "react";
import { modelStyle } from "../../lib/model-colour";
import styles from "./assets.module.css";

/**
 * The credit every answer on an asset page carries: the model's name and "AI-generated", and xAI's
 * "Written with Grok" on Grok answers. Anything passed as children follows on the same line.
 */
export function AnswerCredit({ memberId, label, children }: { memberId: string; label: ReactNode; children?: ReactNode }) {
  return <>
    <div className={styles.quoteMeta}>
      <strong className="model-label" style={modelStyle(memberId)}>{label}</strong> · AI-generated
      {children && <> · {children}</>}
    </div>
    {memberId === "grok" && <p className={styles.note}>Written with Grok.</p>}
  </>;
}
