# Scores

`scoreRound` takes validated `RoundReadings`, their corresponding committed round (proof and market file), a
market history port, an explicit as-of time in UTC milliseconds, and the previous scores for the round
(`null` on first scoring). Pass the round returned by the committed-round loader after verifying its finalized
proof. A history request failure leaves the affected figures unpriced and the next run can retry.

## Entry selection

Use the first positive CoinGecko USD price point stamped at or after `proof.blockTime`, up to six hours
after commit and no later than the supplied as-of time. The scorer records one entry per distinct asset
and benchmark in the round. Missing entries leave the affected outcomes pending, even after a target close
has matured. Re-scoring preserves each saved timestamp and price, since CoinGecko can change the range
granularity as the data ages. The committed snapshot remains the asked price for display.

## Close selection

For horizon N, use the first UTC midnight at or after `proof.blockTime + N × 24 hours`. A commit at 14:00 UTC
on June 1 uses the June 3 00:00 UTC price at N = 1. A commit exactly at midnight on June 1 uses June 2 00:00 UTC.
`DailyClose.date` is the UTC day that **ends** at that midnight, so those two requests use June 2 and June 1,
respectively. The close must have arrived by the supplied as-of time, including equality, and is always
strictly after the commit. Earlier, later, and neighboring closes are never substituted. Future horizons are
`pending`. A matured horizon with a missing or invalid required price is `unavailable` and can be retried.

Each holding return is `close / entry - 1`. Excess return subtracts the corresponding benchmark's holding
return using the benchmark's own entry and the same close time. Returns are
decimal fractions. A scored pick figure has count 1. Missing and pending figures have count 0.

## Counts and output

- The record counts one majority pick per model, open question, asset and round. The majority comes from the
  readings board and uses more than half of the analyzed answers. Each pick keeps its snapshot price and time,
  target close times and maturity. `modelRecords` reports equal-weight means of priced asset and excess returns
  by panel member, pinned model version and horizon, with pending counts. Stock picks only contribute asset
  returns. Each mean says `too early` until it has 30 scored picks, including repeated picks across days.
- The asset series counts one resolved pick mention per asset per analyzed open answer. Each mention starts at
  100 at entry and contributes `100 × close / entry` when the selected horizon can be priced. `afterMentionSeries`
  averages those paths across rounds with equal weight per contributing mention. The total `mentions`
  includes picks awaiting usable prices. Each point gives the priced and pending counts for that horizon.
- Both views exclude fallbacks, unresolved names, house questions and the house assets. Thin assets stay
  eligible. These hypothetical returns assume the prices were tradeable.
- `writeRoundScores(dataDirectory, scores)` atomically replaces `data/scores/<round_id>.json` under the
  supplied data directory. It uses canonical JSON and does not embed a generation time. Recompute the file
  as horizons mature while passing the previous file back to `scoreRound`. Pass one score file per round to
  the summary functions. Schema 2 files have no saved entries. Re-score them from committed inputs before
  publishing.
