import type { ComparisonDetails, TrackingChanges } from "../../src/core/round-comparison";

export function ComparisonSamples({ models }: Pick<ComparisonDetails, "models">) {
  const matched = models.filter(({ status }) => status === "matched");
  const unmatched = models.filter(({ status }) => status === "unmatched");
  return <>
    {matched.length > 0 && <p>Matched analyzed answers, earlier to latest · {matched.map(({ label, before, after }) =>
      `${label} ${before} to ${after}`).join(" · ")}</p>}
    {unmatched.length > 0 && <p>No matched answers for {unmatched.map(({ label }) => label).join(", ")}.</p>}
  </>;
}

export function FirstRoundPicks({ models }: Pick<ComparisonDetails, "models">) {
  const newModels = models.filter(({ status }) => status === "new");
  if (!newModels.length) return null;
  return <div>
    <h3>First-round picks</h3>
    {newModels.map(({ id, label, after, picks, noAnalyzedAnswers, allCallsUnavailable }) => <p key={id}><strong>{label}</strong> ·{" "}
      {noAnalyzedAnswers ? `No analyzed answers this round.${allCallsUnavailable ? " All calls were unavailable." : ""}`
        : <>{after} analyzed open answers.
          {picks?.length ? ` Picked ${picks.map(({ symbol, count }) => `${symbol.toUpperCase()} (${count} of ${after})`).join(", ")}.`
            : " No resolved picks."}</>}</p>)}
  </div>;
}

export function TrackingNotes({ entering, leaving }: TrackingChanges) {
  if (!entering.length && !leaving.length) return null;
  return <details>
    <summary>Tracking changes</summary>
    {entering.length > 0 && <><h3>Entering tracking</h3><ul>{entering.map(({ id, name, symbol }) => <li key={id}>
      <a href={`/visibility/?q=${encodeURIComponent(id)}#find-token`}>{name} ({symbol.toUpperCase()})</a>
    </li>)}</ul></>}
    {leaving.length > 0 && <><h3>Leaving tracking</h3><ul>{leaving.map(({ id, name, symbol }) => <li key={id}>
      <a href={`/visibility/?q=${encodeURIComponent(id)}#find-token`}>{name} ({symbol.toUpperCase()})</a>
    </li>)}</ul></>}
  </details>;
}
