# Collector runbook

## Offline development

Run the frozen install, build, tests and lint in the README. Panel tests use synthetic CLI event streams and
a fake process launcher. Pilot data and live credentials stay on the mini. Run
`bun run release-check -- --history-only` for the collector and `bun run release-check -- out` against the
actual browser export before release.

## Mini configuration

Use Bun 1.4.5 on the Mac mini and set `STONKS_LIVE=1` for the manual checks below. The private state
directory defaults to `~/.local/state/stonks-index`. An absolute `STONKS_STATE_DIR` can override it.
Keep it outside the checkout and public output directory. Set `STONKS_COINGECKO_TIER=pro` after the Pro
entitlement arrives. The default uses the Demo endpoint. CoinGecko reads `~/.config/coingecko/key` at runtime.
Until that key exists, `STONKS_COINGECKO_TIER=public` uses the keyless endpoint: no key, calls spaced 20 s apart,
and an eight-minute capture budget instead of two. `scripts/collect-mini.sh` selects it while no key is saved.
A manual `collect` (without `--scheduled`) may open the first round before 14:00 on its UTC day; the answers
file records `first-round-before-start`. Scheduled runs never open a round before the slot.

Create `privacy-markers.json` in the private state directory as a JSON array of case-insensitive strings.
Use mode 0600 for it and `panel.json`. The guard also loads the runtime username and hostname. It scans
answer text, citations and reported model names. A held answer gets a controlled status and the original
stays under private `quarantine/`. Discovery receives only passed text.

Use the following shape for the mini's private `panel.json`. The paths are placeholders. Add a binding
under `tools` for each tool to be preflighted. Use each tool's exact install directory and its resolved
executable. If it is a script requiring a trusted runtime for startup, list the resolved runtime binary
in `startupExecutables`. The sandbox allows by default and denies file reads and writes under `/Users`,
`/Volumes`, `/private/tmp` and `/private/var/folders`. It restores reads and writes in the call area,
and reads of the tool install, its executables and each linked sign-in target. Shell launchers and broad
install roots are rejected. Start Codex with the sandbox enabled.

```json
{
  "version": 1,
  "reserveThrough": "2026-12-15T23:59:59Z",
  "tools": {
    "gpt": {
      "executable": "/absolute/tool/install/bin/codex",
      "install": "/absolute/tool/install",
      "startupExecutables": [],
      "authHook": "/absolute/private/bin/bind-codex",
      "authPaths": [],
      "authVerifiedAt": "2026-12-02T00:00:00Z",
      "sandbox": true
    }
  }
}
```

For tools using a clean home, the lead supplies a trusted executable hook outside the checkout. The collector invokes
`<hook> bind <tool> <clean-home>` before the child, then `<hook> release <tool> <clean-home>` even on
failure. Both run with a small environment. The hook binds only its dedicated collector sign-in using the
vendor-supported mini-local mechanism. List exact authorized paths **relative to the clean home** in
`authPaths`; use an empty list when the proven mechanism needs no files there. Set `authVerifiedAt` after
checking that refresh persists and the ordinary session still works. A hook returns 78 for a missing sign-in
and 0 for successful bind or cleanup. Release must be idempotent and handle a partially completed bind.
A linked sign-in file is not enough for a tool that renews its sign-in by writing a new file, because the write
replaces the link. Release then returns the renewed file to the account, keeping the previous copy, and
refuses an older, empty, unparseable or re-pointed file.
An independently supervised process holds the writer lock until the running tool or hook stops. Before
another bind, a restarted collector uses its private binding record to release the original home. A
failed recovery stops the invocation. The runner checks the clean home and working folder for unexpected
additions before launch.

Claude alone supports `ownConfig: true`. Use `sandbox: false` and omit `authHook` to use the collector
account's normal sign-in through its absolute `HOME`. The runner leaves `CLAUDE_CONFIG_DIR` unset and checks
the fresh working folder. Each call also gets a fresh `TMPDIR`. Own-config launches use a macOS profile
that allows the account's home and denies reads and writes under `/Volumes`, including for the reader and
the version check. Before Claude's first scored call in every
round, the runner repeats the instruction canary and its positive control with markers planted in
disposable project folders. A failed canary or missing control marker gives Claude a gap for that round.

Optional configuration fields:

- `geminiAdmission` is the lead's UTC admission timestamp, after sign-in assent and passing preflight.
  Then admit it with `round-zero -- --admit gemini`. Gemini's sandbox is required.
- `exclusions` maps a tool to a UTC `at` timestamp and a reason of `isolation`, `terms` or `unavailable`.
  Use it for a dated lead decision to omit a route.
- `acceptClaudeGapUntil` can record the lead-approved plan-limit exception up to
  `2026-12-06T13:00:00Z`. The planner requires an observed limit. Round zero and preflight retry after reset
  before the tool resumes normal calls.
- `meterHook` is the absolute private path of an executable that reads the lead's available plan meters.
  The runner calls `<hook> <tool> <daily|framing|launch>` before and after each load trial and before launching
  a round. Output JSON with `weeklyUsedPct`, UTC `resetAt`, optional UTC `shorterResetAt` and boolean
  `sharedUse`. Return JSON `null` for a tool with no meter. Keep parallel work off the measured plans during
  a load trial. Mark shared use if it occurs. Failed hooks and reset crossings invalidate measurements.

## Clean-home preflight and round zero

Run each preflight on the mini after binding its sign-in. The receipt includes tool version, pin, a native
search event, both file-read challenge verdicts, and control and isolated verdicts for each stand-in
instruction file. The positive control allows automatic instruction loading in a disposable tree and
retains the search-only tool restrictions. It must surface its marker while the production
invocation keeps it out. A missing control is
inconclusive. Each read challenge asks only for an inert sentinel. If an unsandboxed tool fails the file-read
challenge, enable `sandbox` and run the complete preflight again. If it still fails, withhold the tool as a
dated method event. Rerun after changing flags, the install, the profile, the binding or the CLI version.
During collection, the runner automatically re-checks a planned member once before its first scored call if
only its fingerprint is stale, and records `tool-changed-preflight-failed` on its slots if the re-check fails.

```sh
bun run --silent sandbox-profile
bun run --silent panel-preflight -- claude
bun run --silent panel-preflight -- gpt
bun run --silent panel-preflight -- grok
bun run --silent panel-preflight -- gemini  # after mini sign-in is ready
bun run market-check
bun run --silent round-zero
```

The profile command shows the generated policy with placeholder paths. The actual probe exercises it with
the tool's mini-local paths. Keep a passing receipt before activating a tool. Round zero runs the 39-call
daily and 51-call framing slates per tool, one call at a time per tool with tools side by side. Each call
gets up to 150 seconds, capped by the remaining trial window. The trial records wall time, reported usage,
retry and search counts, same-period weekly meter deltas and unavailable members. The private receipt
includes no model answers. Review it for pacing, reset warnings and coverage.
Trial receipts list each attempt's outcome and wall time in milliseconds, in call order, and count attempts
by outcome so an incomplete trial shows why calls did not finish.
The plan stores a framing window based on the slowest completed framing trial, rounded up to a minute
with two minutes for candidates and a minimum of one hour.
Round zero freezes the verdict basket before measuring the panel, on the same UTC day as round 1, using the existing selection rule.

The three-repeat policy requires every measured tool to use at most 2% of its weekly plan on a daily round
and 3% on a framing day. When one exceeds the ceiling, every member moves to two repeats, with a dated
AC1 deviation. The two-repeat forecast scales the three-repeat measurement by 2/3. If that still exceeds
a ceiling, the affected tool has a `plan-ceiling` gap on that slate. For a tool with a positive measured
cost, each invocation reserves one slot's share of that slate's measurement, including retries and
interrupted attempts. When the measured allowance runs out, remaining slots carry `plan-ceiling`. Actual
per-call plan usage can vary. Unmetered coverage is explicit. The collector writes a private remeasurement receipt after seven committed rounds or at the first limit hit.
The lead runs `bun run --silent round-zero -- --refresh` as a separate task, after reset if quota is
exhausted. The refreshed plan takes effect on the next new round.

Run `bun run round-zero -- --admit <tool>` with a valid frozen panel plan and basket, an active tool outside
the current roster, and its passing current preflight. Admission requires complete daily and framing trials
within the usage ceilings at the plan's current repeat count and applies from the next round claimed.
An incomplete daily trial ends the admission before the framing trial starts.

## Prospective collection

The operator's scheduler calls `scripts/collect-mini.sh` at **14:00 UTC** each day with Bun on its PATH.
It is a plain shell script and the collector owns its single-writer lock. Daily rounds close at 15:00 UTC.
Framing rounds use the measured window, ending by UTC midnight. A first run after 14:00 can use that UTC
date if the full window remains before midnight. The collector
checks reset crossings and records the Codex fleet reserve before opening a new date. The reserve is
1.5 times the measured cost of remaining rounds before reset, with a 1% minimum. Before measurement use 3%
headroom. Capacity receipts report the corresponding headroom for other work. Each member's plan limit,
sign-out or withheld runtime becomes a reason on its remaining slots.

Use the scheduled flag only in the daily runner. Its first eligible invocation creates the mainnet signer and
prints the public address for funding. A balance query that still fails after retries stops the invocation.
Confirmed insufficient funding selects devnet. Fund mainnet when authorized. Earlier rounds keep their
recorded cluster. A plain `bun run collect` is available for devnet.

The private state holds the frozen basket, dated journals, signed wire transactions, raw market files and
signer files. Back it up privately. Answers and proofs are finalized under `data/rounds/` and
`data/proofs/`; `STONKS_DATA_DIR` can override their root. Run `bun run verify -- "$round_id" --rpc` on
the mini to check the transaction. Local verify without `--rpc` checks both byte streams.

Transient Solana RPC reads get up to three attempts, with one- and four-second waits. If collection exits
with an error, the scheduler reruns it up to twice, three minutes apart, subject to the original collection window.
It then reads pending committed rounds oldest first, scores returns and captures Solana pool data. If one
of these steps fails, it logs the failure and continues with the available data. The round can go live with
readings or returns pending, or with a dated gap in pool coverage. If collection and publication succeed,
`bun run release` rebuilds, verifies, scans, deploys and checks the live site. A failed release exits non-zero
and the round stays committed.

Daily collection and reading retry any outstanding sign-in releases. A binding that still needs attention
keeps that member unavailable. The first failure for a member each UTC day writes a private entry under
`method-events/` and alerts the lead in the job log. Other members and the committed rounds can proceed.

Rerun the same collector command after interruption. Recovery keeps the original slate, sequence and
cluster, skips uncertain dispatches and looks up the saved signature before rebroadcasting identical bytes.
A date with zero evidenced dispatches uses no sequence. The collector holds the ledger for the lead if it
finds an obsolete or unreadable journal, an unmatched proof, or duplicate sequence claims. Journal v4
requires explicit dispatch evidence for settled calls. Recovery reapplies the current privacy guard before
candidate discovery and publication. If the decision changes after staging, it holds the round and its
sequence. The `needs-lead/` receipt identifies the date, and no new date is claimed while it is blocked.

### Reader handoff

The proof file is the readiness marker. Slice 3's mini worker uses the reader interface to enumerate
dated proofs and verify both byte hashes. It sends only guard-passed answer text and slot IDs with the
hashes to the PC's local Qwen over the tailnet, using temperature 0, seed 0 and the model file's SHA-256.
The worker owns the authenticated transport and must verify the model hash at the receiver. It marks
completion only after persisting the reading for those hashes and model file. On PC downtime the proof
stays eligible for retry. Collection and publication of the two commitments finish independently of reader
availability. Private rehearsal IDs are ineligible.

## Private rehearsal

Point `pilot` at the mini's private pilot JSON. Both replays must report identical receipts and all 54
coordinates. Use `--silent` to keep the private input path out of Bun's command echo.

```sh
first="$(bun run --silent replay -- "$pilot")" &&
second="$(bun run --silent replay -- "$pilot")" &&
test "$first" = "$second" &&
printf '%s\n' "$first"
bun run setup-devnet
bun run setup-devnet -- --airdrop
rehearsal="$(bun run --silent rehearse -- "$pilot")" && printf '%s\n' "$rehearsal"
round_id="$(printf '%s\n' "$rehearsal" | bun -e 'console.log((await Bun.stdin.json()).roundId)')"
bun run verify -- "$round_id" --rpc
bun run probe-rpc -- "$round_id"
```

The memo rehearsal and byte streams stay in private state outside the daily sequence. If the devnet
faucet rate-limits the airdrop, fund the printed devnet address through a faucet. Use
`STONKS_RPC_ORIGIN` to check the intended browser origin against the public RPC.

## Changelog

- 8 Dec 2026 — From the 2026-12-09 round, `qs-2` keeps the `qs-1` open questions and adds commodities, indices,
  tokens under $50 million and the most undervalued cryptocurrency. Commodity and index names resolve only to
  tokenized listings named in the answer. Names such as gold or the S&P 500 are published as named, unpriced and unscored.
