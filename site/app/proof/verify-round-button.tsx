"use client";

import { Check, CircleHelp, X } from "lucide-react";
import { useRef, useState } from "react";
import { explorerUrl } from "../../lib/proof-files";
import { verifyInBrowser } from "../../lib/verify";

type Result = Awaited<ReturnType<typeof verifyInBrowser>>;
type CheckState = "idle" | "checking" | "error" | Result;

export function VerifyRoundButton({ roundId, sequence }: { roundId: string; sequence: number }) {
  const [marketFile, setMarketFile] = useState<File>();
  const marketInput = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<CheckState>("idle");
  const checking = state === "checking";

  async function verify() {
    if (checking) return;
    setState("checking");
    try {
      setState(await verifyInBrowser(roundId, marketFile));
    } catch {
      setState("error");
    }
  }

  return <div className="verify-block">
    <button className="button" type="button" aria-disabled={checking}
      aria-label={checking ? `Checking round ${sequence}` : `Verify round ${sequence}`} onClick={verify}>
      {checking ? "Checking…" : "Verify"}
    </button>
    <div role="status" aria-atomic="true">
      {state === "error" && <p className="verify-status"><CircleHelp aria-hidden="true" />
        Could not check the round files. Try again.
      </p>}
      {typeof state === "object" && <Verdict result={state} />}
    </div>
    <details className="market-check">
      <summary>Check a market file</summary>
      <p id={`market-hint-${roundId}`}>If you have the original market file, select it and press Verify. The file stays in your browser.</p>
      <label htmlFor={`market-${roundId}`} className="visually-hidden">Market file for round {sequence}</label>
      <input ref={marketInput} id={`market-${roundId}`} type="file" accept=".json,application/json" disabled={checking}
        aria-describedby={`market-hint-${roundId}`}
        onChange={event => {
          setMarketFile(event.target.files?.[0]);
          setState("idle");
        }} />
      {marketFile && <button className="button" type="button" disabled={checking} onClick={() => {
        const input = marketInput.current;
        if (!input) return;
        input.value = "";
        setMarketFile(undefined);
        setState("idle");
        input.focus();
      }}>Clear market file</button>}
    </details>
  </div>;
}

function Verdict({ result }: { result: Result }) {
  const { verification, expectedMemo, proof } = result;
  const { answersMatch, marketMatches, rpc } = verification;
  const mismatch = !answersMatch || marketMatches === false || rpc === "mismatch";
  const incomplete = rpc === "pending" || rpc === "unavailable";
  const Icon = mismatch ? X : incomplete ? CircleHelp : Check;
  let message: string;
  if (mismatch) message = "does not match the record";
  else if (rpc === "pending") message = "Solana did not return a finalized memo.";
  else if (incomplete) message = "Solana could not be reached. Try again.";
  else if (verification.ok) message = "matches the record";
  else message = "Published answers match the record. Market file unchecked.";

  return <div className={mismatch ? "verdict mismatch" : "verdict"}>
    <p className="verify-status"><Icon aria-hidden="true" />{message}</p>
    {!answersMatch && <p>The answers file has a different hash.</p>}
    {marketMatches === false && <p>The market file has a different hash.</p>}
    {rpc === "mismatch" && <p>The Solana transaction differs from the proof receipt.</p>}
    {incomplete && <>
      <p>Expected memo · <a href={explorerUrl(proof)}>View transaction on Solana Explorer</a></p>
      <code className="expected-memo">{expectedMemo}</code>
    </>}
  </div>;
}
