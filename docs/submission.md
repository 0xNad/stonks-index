# Long Tail submission

CoinGecko × Superteam · Analytics, Data & Media · Due 15 Dec 2026 at 23:59 UTC

## Submission form text

### Title

Stonks Index

### Short description

A daily, on-the-record board for traders showing what the big AI models tell people to buy.

### Long description

Stonks Index asks AI models the same investing questions through their labs’ command-line tools. The board shows which assets are picked, how often the models agree, and what changes when consecutive rounds are comparable. Open an asset to read the original answer beside CoinGecko market data and, where available, dated Solana pool and token checks. Record follows majority picks from open questions and compares their later returns with BTC or SOL where a benchmark applies. Each round is committed on Solana before its outcomes are known, and readers can verify the published answers in their browsers.

The export contains six devnet rounds, 3–8 Dec 2026. In round 6, Claude, GPT and Grok each answered 39 slots, and Reader-1 analyzed all 39 answers per model. Minds counts 36 answered and analyzed per model because it leaves out the unscored House question. Claude missed round 2 after its calls stalled on a macOS permission prompt. [Slot coverage](../data/site/coverage.csv) · [Panel coverage](../data/site/minds.json) · [Method](method.md#changelog)

In round 6’s open questions, models named 20 of 620 tracked coins and picked 17. Record follows 91 open-question majority picks. At the one-day horizon, 60 have scored returns and 31 are waiting for the target close. [Visibility export](../data/site/visibility.json) · [Record export](../data/site/record.json)

### Track fit

This is an analytics dashboard for traders tracking what AI models recommend. It separates picks from names given only as fallbacks, puts model agreement and long-tail coverage in the context of CoinGecko market-cap ranks, and shows the sample behind each result. The public record lets a judge trace an aggregate back to a model response and test the round’s commitment.

### How CoinGecko data is used

CoinGecko data supplies the collection-time market snapshot, resolves model-mentioned assets to CoinGecko IDs and available Solana mints, and gives each resolved asset market context including price, market-cap rank and volume when available. CoinGecko USD price history supplies entry, close and benchmark prices for forward returns. The site shows **Powered by CoinGecko** and separately credits GeckoTerminal where it provides dated Solana DEX coverage.

### How Solana is used

A signed Solana Memo holds SHA-256 hashes of the exact answer bytes and the separate market snapshot. The pipeline waits for finalization before it reads, scores or publishes the round. The browser checks the public answer file against the finalized transaction, and judges who have the original market file can check its hash too. The commitment establishes which bytes match the record as of the block time. Model provenance and the reader’s interpretation remain separate questions.

## Judging walkthrough

On the Board, find **New here? 3 minutes** below **Top picks by question**. Watch the demo, then follow the three numbered links. [Demo video](https://stonks-index.vercel.app/demo/stonks-index-demo.mp4)

1. **Read GPT’s Jupiter pick.** The link lands at **Full answer** for the round 6 Solana tokens question on Jupiter’s asset page. [Full answer](https://stonks-index.vercel.app/assets/jupiter-exchange-solana/#answer-2026-12-08-gpt/open-solana/2)
2. **Check the Solana receipt.** The link opens round 6 on Proof. Follow **Transaction** to the Solana Explorer or select **Verify** to compare the published answers with the finalized memo. [Round 6 proof](https://stonks-index.vercel.app/proof/#2026-12-08)
3. **Download CSVs and get the feeds.** Open Data for `picks.csv`, `coverage.csv`, the JSON and RSS feeds, and `llms.txt`.

### Demo recording plan

The captioned recording plan runs 2:19. Rehearse with **Round 5 · 7 Dec 2026 · devnet**.

| Time | What the video shows |
| --- | --- |
| 0:00–0:07 | Open the **Board**. |
| 0:07–0:15 | Scroll to **Today’s read**. |
| 0:15–0:22 | Show **Top picks by question**. |
| 0:22–0:29 | Show round stats and how the **Stonks Index** was calculated. |
| 0:29–0:38 | Open **Coverage and calculation** for verdict-call counts. |
| 0:38–0:44 | Select the **Solana** tab in **Who said what**. |
| 0:44–0:51 | Show the Solana question’s coverage and picks. |
| 0:51–1:00 | Show the **Verdict basket** and missing verdicts. |
| 1:00–1:08 | Open **Jupiter** and show the models’ verdict, then how often it was named or picked. |
| 1:08–1:15 | Show the available **Solana safety** checks. |
| 1:15–1:21 | Scroll to **In their words**. |
| 1:21–1:30 | Open GPT’s **Full answer** for the Solana tokens question. |
| 1:30–1:35 | Search **AI visibility** for Jupiter. |
| 1:35–1:40 | Open the result to show its counts and badge. |
| 1:40–1:48 | Open **Embed** for the badge. |
| 1:48–1:57 | Show target closes and price status in **Majority pick outcomes** on **Record**. |
| 1:57–2:05 | Follow the Board’s round chip to the fingerprint and transaction on **Proof**. |
| 2:05–2:10 | Select **Verify** on the round’s row. |
| 2:10–2:19 | Wait for and show the verification result. |

## Screenshots to capture

Use the committed export through round 6 for the screenshots. Keep the labels, denominators and attribution visible wherever they support the claim.

| Page | State to capture | What it shows |
| --- | --- | --- |
| **Board** `/` | **Solana** tab selected. Open GPT’s marks and the agreement disclosure for **Jupiter**. | How the answer samples and per-model counts support the majority and mindshare figures. |
| **Jupiter** `/assets/jupiter-exchange-solana/` | **Reality check** with **Powered by CoinGecko**, and **In their words** with **Full answer** expanded for GPT’s round 6 Solana pick. Use a tall capture if needed. | The asset’s market context and its original model answer. Preserve any visible coverage gap. |
| **Record** `/record/` | **Majority pick outcomes**, with the **Outcomes by horizon** column visible for picks with scored one-day returns and picks waiting for the target close. | Exact UTC target closes and the published returns or reasons they are still missing. |
| **Proof** `/proof/#2026-12-08` | Round 6 after **Verify** succeeds, with the **devnet** label, transaction link and **Market file unchecked** wording visible. | The browser matched the public answers to a finalized memo and reports the scope of the check. |

## Pre-submission checklist

- [ ] **Mainnet memo switch.** Confirm the funded mainnet signer is active for a new prospective round. Verify the finalized mainnet memo from the public site before saying mainnet is in use. Historical rounds keep their recorded cluster. [Collector runbook](collector.md#prospective-collection)
- [ ] **Public deploy URL.** Open the final static deployment signed out and check the scripted routes, downloads and browser verification. Add the public demo URL to the form.
- [ ] **Rounds count.** Confirm the dated devnet rounds on the final export’s **Proof** page. The committed export contains six devnet rounds dated 3–8 Dec 2026. Refresh the count, model coverage and pending results if the export changes. Check the submission minimum against the spec. [Acceptance criteria](spec.md#acceptance-criteria)
- [ ] **Demo key.** Confirm the CoinGecko hackathon credential and its tier on the collector, or record that the collector still uses the keyless endpoint. Keep credentials out of the repo, static export, video and screenshots. The judge-facing static demo requires no key. [Collector configuration](collector.md#mini-configuration)
- [ ] Pass the release secret scan on the repository history and the final browser export before publication. [Offline development checks](collector.md#offline-development)
- [ ] Confirm the public repository opens signed out and includes setup instructions and a placeholder-only environment example. Capture the screenshots, rehearse and record the video within the limit, and test the public video link before adding it to the form.
