import { ExternalLink } from "lucide-react";
import type { Proof } from "../../../src/core/types";
import manifest from "../../.generated/proofs.json";
import proofSlots from "../../.generated/proof-slots.json";
import { explorerUrl, proofFiles, proofFilesUrl } from "../../lib/proof-files";
import { editorialMetadata } from "../../lib/share-metadata";
import { EmptyState, Screen } from "../screen";
import { VerifyRoundButton } from "./verify-round-button";
import { ProofSlots } from "./proof-slots";
import type { ProofSlot } from "./proof-slots";

export const metadata = editorialMetadata("/proof/");

const proofs = manifest as Proof[];

export default function ProofPage() {
  return <Screen section="/proof/" title="Proof"
    intro="A Solana devnet transaction timestamps a fingerprint of the original answers before any returns exist. Verify checks that the published answers match it.">
    {proofs.length === 0 ? <EmptyState title="No committed rounds yet." /> : (
      <ol className="proof-list" role="list">
        {proofs.map(proof => <ProofRow key={proof.roundId} proof={proof} />)}
      </ol>
    )}
  </Screen>;
}

function ProofRow({ proof }: { proof: Proof }) {
  const files = proofFiles(proof.roundId);
  return <li className="panel proof-row" id={proof.roundId}>
    <div className="proof-summary">
      <div>
        <h2>Round {proof.sequence}</h2>
        <time dateTime={proof.roundId}>{proof.roundId}</time>
      </div>
      <dl className="proof-fields">
        <div>
          <dt>Answers SHA-256</dt>
          <dd><code>{proof.answersSha256.slice(0, 12)}…</code></dd>
        </div>
        <div>
          <dt>Solana · {proof.cluster}</dt>
          <dd><a className="icon-link" href={explorerUrl(proof)}>
            Transaction <ExternalLink size={16} strokeWidth={1.5} aria-hidden="true" />
          </a></dd>
        </div>
      </dl>
    </div>
    <div className="proof-body">
      <VerifyRoundButton roundId={proof.roundId} sequence={proof.sequence} />
      <div className="proof-downloads">
        <a href={proofFilesUrl + files.answers} download>Answers JSON<span className="visually-hidden"> for round {proof.sequence}</span></a>
        <a href={proofFilesUrl + files.proof} download>Proof JSON<span className="visually-hidden"> for round {proof.sequence}</span></a>
      </div>
      <ProofSlots roundId={proof.roundId} slots={(proofSlots as Record<string, ProofSlot[]>)[proof.roundId] ?? []} />
    </div>
  </li>;
}
