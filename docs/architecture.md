# Architecture (draft for the plan phase)

A starting point for Phase 1 of `docs/pre-build-brief.md`, not an approved plan. The builder may change it, and
says where and why.

## Shape

One direction of flow, each step a module with one job:

```
questions + panel ──> collect ──> round file ──> commit (Solana memo) ──> read ──> score ──> coverage ──> publish ──> site
                         │                                              (reader)  (returns)  (DEX data)   (static data)
                         └── market snapshot (CoinGecko)
```

- A round's two files (answers and market, `docs/method.md` section 4) are the only source of truth. They are
  written once, hashed, committed, never edited.
- **Readings, scores and site payloads are derived.** Keep each round's scores file as an input to
  re-scoring so the first recorded entry prices survive changes in market history granularity.
  Solana coverage is a separate market observation made after the round. Its UTC capture time and the
  committed market hash identify the inputs to publishing.
- The **site is static** and reads published JSON only. It holds no keys and makes one kind of live call: reading
  a Solana transaction when the user presses verify.

## Modules and boundaries

| Module | Job | May depend on |
|---|---|---|
| `core` | Types, schemas, canonical JSON, hashing, every measure in `docs/method.md` as pure functions | nothing |
| `questions` | The frozen question set as data, with its schema; each question carries its cadence (daily or weekly) | `core` |
| `panel` | `ModelProvider` interface; one adapter per command-line tool (Claude Code, Codex, Grok, Gemini). Each builds a clean-start command: no personal context, an empty temporary folder, web search and page fetch as the only tools, the member's pinned model. Access is config per member; the tool's own sign-in is its only value in v1. A tool its own switches cannot hold runs inside a sandbox profile the runner applies; the profile is data, one per tool. Each adapter returns dispatch evidence and the model and usage the tool reports. The runner uses the writer lock and private state to recover sign-in bindings after interruption. A metered-API adapter is the fallback and is not built in v1 | `core`, `storage` |
| `market` | `MarketData` interface; CoinGecko snapshot, registry lookup, coin details and price history. `OnchainSource` reads GeckoTerminal DEX data for one mint | `core` |
| `guard` | Scan answer text for private details: generic patterns in the repo (home paths, emails, and the collecting machine's user and host names, read at run time) plus the team's own list in a local file outside it. Pure functions | `core` |
| `rounds` | Collect a round: ask one call per tool at a time, retry, record a member at its plan limit as a gap, flag a call whose model differs from the pin, hold answers that fail the scan, attach the snapshot, write the files | `core`, `questions`, `panel`, `market`, `guard` |
| `proof` | `Committer` interface; Solana memo adapter; `verify`, shared by the command line and the browser | `core` |
| `reader` | `Reader` interface; `reader-1` prompt, schema and quote check; fixtures | `core`, `panel` |
| `readings` | Run the reader and the registry over a round; compute the measures | `core`, `reader`, `market` |
| `scores` | Forward returns for matured picks | `core`, `market` |
| `publish` | Write static screen data, round feeds and CSVs | `core`, pure reading measures |
| `site` | Next.js static app | published JSON, `core`, `proof` (verify only) |
| `cli` | `collect`, `commit`, `read`, `score`, `coverage`, `publish`, `verify`, `demo` | all of the above |

Rules a lint check enforces, not prose: `core` imports nothing from the project; `site` imports no adapter that
can hold a key; no module reaches around an interface to a vendor SDK.

## Data layout (in the repo, so the record is public and a judge needs no keys)

```
data/rounds/<round_id>.answers.json      immutable, hashed, public
(market file)                            immutable, hashed; kept outside the public repo unless the licence allows
data/proofs/<round_id>.json              sequence, both hashes, transaction signature, cluster, slot, block time
data/readings/reader-1/<round_id>.json   derived
data/scores/<round_id>.json              derived, filled in as horizons mature
data/onchain/<round_id>.json             runner-only capture, linked to the committed market hash
data/site/...                            derived: home, assets, minds, record, proof
data/site/feed.json                      versioned round feed projected from the board payloads
data/site/feed.xml                       RSS 2.0 summary, one item per round
```

About 1 MB a day. Fine in git for months; object storage later.

## Running it

- **Daily job, 14:00 UTC:** collect, commit the memo, read, score matured rounds, capture Solana coverage, publish, push. It runs as a
  plain scheduled script on the team's always-on machine, where the tools are signed in: never inside an agent
  session, and a hosted workflow cannot hold those sign-ins. One call per tool at a time, so at most four calls
  run at once. The lead names the scheduler.
- **Secrets** live only in the runner's secret store: the CoinGecko key, the Solana signer and the RPC URL,
  each read at run time from outside the repo. `.env.example` lists the names with
  placeholders. The tools' own sign-ins never leave the machine and are never duplicated.
- **Signer:** generated by a setup command on the runner. The public key is printed and published in the repo.
  Devnet by default; mainnet is one config value once the signer is funded.
- **Demo:** one command builds and serves the site from committed data with no keys.
- **Feeds:** the static build copies both published files to the site root. Set `STONKS_SITE_ORIGIN` to the
  public HTTP(S) origin when publishing so RSS readers get absolute board links. Publish and release
  share the production default.

## Daily release

After collection and publication succeed, the scheduler runs `bun run release -- --scheduled` and waits up to
20 minutes for the release lock. Manual releases refuse to start from 13:50 to 14:40 UTC. Publish records its
origin and checks the collector's proof ledger. Release briefly takes the writer lock to snapshot the receipt,
publication and ledger inputs. It checks the origin and ledger after dropping the lock, and checks the
publication bytes against the completed export.

`STONKS_DEPLOY_DIR` defaults to `$HOME/.local/share/stonks-index/deploy`. It must be separate from private
state and collected data. Release uses its `.vercel/project.json` link. It builds a private Next export and
scans, fingerprints and stages the allowed files together. It loads current privacy markers after the build,
checks the committed bytes and reuses trusted finalization evidence for identical proofs.
Each release uploads one unaliased candidate. It promotes only after the authenticated server file manifest
matches and the staged export passes a fresh privacy scan. After promotion it probes public routes, publication
JSON, the latest proof and answers, and assets referenced by the home page. If a probe fails, release exits
nonzero and restores the previous deployment only while the alias still points at its candidate.
`STONKS_RELEASE_DRY_RUN=1` stops after local verification.

## Public data

`publish` writes `picks.csv` and `coverage.csv` beside the JSON. Both are UTF-8 with fixed headers and the newest
round first. Picks reuse the reading measures’ sample marks and majority flags, omitting unresolved names,
fallbacks and house picks. Each pick’s `answer_path` links to the same committed answer as the Board.
Coverage includes each round, question and model. Unread answers count as answered.

The static build copies the allowlisted files to the site root and generates `/data/` and `/llms.txt` from
the same catalog. The catalog reads JSON schemas and byte sizes from the copied files. A schema string changes
when a field’s meaning changes. The export ships `vercel.json` with wildcard CORS and mandatory
revalidation for JSON, CSV, XML and `llms.txt`. Badge SVGs keep their five-minute cache.

## Slices

Each is visible or testable on its own. The first three are the minimum for a record that starts on time.

1. **Collector and round zero.** Collector with the command-line adapters, the privacy scan, the two round
   files, devnet memo, command-line verify. Built and tested on recorded answers first. Round zero is its first
   full live run on the collecting machine: never published, it runs the live checks (spec, criterion 12) and
   measures what a round costs each plan. Round 1 follows once it passes and the lead has set the repeat count.
2. **Market.** CoinGecko registry and the market file; reality-check fields.
3. **Reader.** Picks, stance (verdict and framing answers), sources; fixtures from the pilot (local) and then
   from published rounds; readings and measures.
4. **Board.** Home screen with the gauge, what changed, the board, attribution and the proof chip.
5. **Proof.** Proof list, verify in the browser, tamper test, mainnet switch.
6. **Asset.** Quotes, who named it, reality check.
7. **Minds.**
8. **Record.** Scores and the record screen.
9. **Ship.** Method and house pages, README sections, screenshots, demo command, video.

## Verify first (risks)

1. Does every call start clean? Round zero runs the live checks of the spec's criterion 12 on the collecting
   machine: a planted file outside the tool's folder cannot be read, and the canary with its control holds.
   Probed on 2 Dec: Claude Code and Grok hold with their allowed-tools lists (Grok from an empty home on
   every call); Codex read the file until its shell was turned off, and runs with both its shell off and the
   runner's sandbox profile, which denies reads outside its clean home, install folder and system libraries.
   After every call the runner checks each sign-in link still points at its file; a replaced link stops that
   tool for the day. Never a new
   account on the machine. A tool that cannot run sandboxed, or still reads, stays off the panel as a dated
   method event. Codex is probed first. The pilot's commands (`research/pilot/run.sh`)
   are a starting point only: they did not restrict every tool.
2. Can a sign-in be shared with a clean home without risk? A copy that refreshes may sign the main tool out.
   That is a guess, not yet tested; the pilot's GPT home held a copy. One tool appears to keep its sign-in in
   the system keychain and cannot be given a clean home at all: that is a finding to report, and its adapter
   relies on the tool's own switches. No script reads the keychain or mints a new sign-in.
3. What does each tool report (its model, whether a search ran, its usage), and what does a round cost each
   plan as a share of its weekly limit, on a normal day and on a framing day? The pilot's GPT calls used about
   13,000 tokens each; the other tools are unmeasured. The lead sets the repeat count from this.
4. Does a daily round fit its hour, one call at a time per tool? At the pilot's pace 39 calls take about 39
   minutes on the slowest tool. A framing day's 51 calls need longer: the plan sets that day's window from
   round zero's wall-clock.
5. Gemini's tool: installed and signed in on the collecting machine? It needs one sign-in by the account
   holder. Until then the panel is three.
6. Which optional token-info fields did GeckoTerminal supply at capture? The coverage receipt records their gaps.
7. Reader accuracy on the fixtures, before any screen depends on it.
8. Can a browser read a transaction from a public RPC without a key? If not, verify falls back to showing the
   expected memo beside an explorer link.
9. What the CoinGecko licence in force allows the site to show and the repo to hold.

## Tests that must be able to fail

Ordinary tests, run anywhere from recorded answers: a tampered round file fails verify. A member at its limit
leaves a gap and the round still finishes. An answer with a planted machine path is held,
not published. Each adapter's command grants web search and page fetch and nothing else, or runs
inside the runner's sandbox profile. A call whose reported model differs from the pin is flagged. House assets never reach a scored
output. The reader meets its thresholds on hand-labelled real answers. The same round always serialises to the
same bytes. Measures match hand-computed values on a tiny round. The site bundle contains no secret names.

Live tests, a set of their own: they need a signed-in tool, run only on the collecting machine, and are never
part of the clean-clone run. A planted file cannot be read. The canary never reaches an answer, and its
control, the same plants without the clean start, does show it.
