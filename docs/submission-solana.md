# Stonks Index · Solana Perps and Prediction Markets

## Submission form

**Project name**

Stonks Index

**One-line pitch**

Daily analytics on AI investing advice and preferences for traders and builders.

**Short description**

Stonks Index tracks AI models’ investing advice and preferences. Traders can see what models recommend, where they agree, what changed and how past picks performed as outcomes mature. Builders can check whether models pick their token and use the feeds and CSVs in bots and agents. Each round commits the original answers and market snapshot on Solana devnet before outcomes exist. Anyone can verify the published answers in their browser.

**Long description**

AI models give buy advice at scale, and individual answers are hard to compare. Stonks Index asks a panel the same investing questions in fresh calls and publishes a daily board of picks, model agreement and changes across comparable rounds. Every pick can be traced to the original answer. Record follows open-question majority picks from post-commit prices and compares outcomes with BTC or SOL where a benchmark applies. Token teams can search AI visibility by name, ticker or CoinGecko ID. The tracked list combines CoinGecko’s global and Solana rankings with its trending list. Builders can fetch the same published data for their own tools. A finalized Solana Memo lets readers check that published answers match the bytes committed before the outcome window.

**Category**

Infrastructure · Data and analytics. Stonks Index gives traders and builders a public research dataset and a way to verify when its inputs were committed. Bots, agents and dashboards can consume the exports.

**Links**

- [Live demo](https://stonks-index.vercel.app)
- [Demo video](https://stonks-index.vercel.app/demo/stonks-index-demo.mp4)
- Source code: this repository, once it is public

## What we built during the hackathon

The repository started on 2 Dec 2026, during the hackathon. All capabilities below were built during the event. Dates are from Git history and the published round records.

| Date | What landed |
| --- | --- |
| 2 Dec 2026 | Project and method, fixed questions, isolated model CLI collection, privacy screening and the Solana Memo pipeline. |
| 3 Dec 2026 | CoinGecko snapshot and registry, reader and return scoring, the first devnet round and browser proof. Board added the basket index, model agreement and matched-round comparisons. Asset pages added full answers and GeckoTerminal liquidity and safety chips. Minds, Record, weekly Snapshot, Method, the unscored House question and the local demo landed. |
| 4 Dec 2026 | Round 2 landed and reader-1 re-read it after the permission fix. Daily JSON and RSS feeds, searchable AI visibility with embeddable badges, the Data page, picks and coverage CSVs, `llms.txt` and cross-origin access for data files. Share previews, AI attention movers, Today’s read, the home track record and a one-line explanation under the home title. A daily release that redeploys the site after each clean round, and a captioned demo-video recorder. Copy fixes from a judge’s-eye review put the proof up front and labelled past price moves as prior. |
| 5 Dec 2026 | Round 3 went live with all three models answering. The first one-day returns appeared on Record. The reviewed release pipeline landed and the daily runner was updated to build, verify and deploy the site from round 4. |
| 6 Dec 2026 | The scheduled run produced round 4’s answers, readings, scores, proof and site data, which were checked in on 7 Dec. |
| 7 Dec 2026 | Round 5 landed, the Board put agreed picks and the index first, and the demo was re-recorded on the new layout. |
| 8 Dec 2026 | The scheduled run added round 6’s answers, readings, scores, proof and site data. |

## Who it is for

- **Traders** can inspect the kind of buy advice AI gives at scale, see where the panel agrees and what changed across comparable rounds, and check past picks as outcomes mature. [Board](https://stonks-index.vercel.app/) · [Record](https://stonks-index.vercel.app/record/)
- **Builders** can see whether AI names or picks their token and which models and questions account for it. Bot and agent developers can consume the open JSON feed and CSVs or start with `llms.txt`. [AI visibility](https://stonks-index.vercel.app/visibility/) · [Data](https://stonks-index.vercel.app/data/) · [llms.txt](https://stonks-index.vercel.app/llms.txt)

## Why Solana

A signed Solana Memo commits the hashes of the original answers and the separate market snapshot before measured outcomes exist. The browser checks the public answer bytes against the finalized memo. Anyone with the original market file can check its hash too. Commitments run on **devnet** today. [Proof](https://stonks-index.vercel.app/proof/)

Every visibility check includes CoinGecko’s top 250 Solana ecosystem tokens. Eligible asset pages show liquidity and token-safety chips based on dated GeckoTerminal observations. Round 2 includes reported pool liquidity for Jupiter. [Visibility export](https://stonks-index.vercel.app/visibility.json) · [Jupiter asset page](https://stonks-index.vercel.app/assets/jupiter-exchange-solana/)

## How it works

1. **Ask.** Run the same investing questions in fresh calls through the labs’ own command-line tools.
2. **Capture.** Save the answers, screen for private details, and save a separate CoinGecko market snapshot.
3. **Commit.** Write both hashes to a signed Solana Memo and wait for finalization.
4. **Read.** Extract picks, fallbacks and stances, verify excerpts against the original text and resolve asset IDs.
5. **Score and check.** Track open-question majority picks from post-commit prices and fetch dated GeckoTerminal data for eligible Solana assets.
6. **Publish.** Export the board, visibility, returns and downloads. Readers can verify the round in the browser.

## Limits

The current export contains six devnet rounds, 3–8 Dec 2026. In round 6, Claude, GPT and Grok each answered 39 slots, and Reader-1 analyzed all 39 answers per model. Minds counts 36 answered and analyzed per model because it leaves out the unscored House question. Claude missed round 2 after its calls stalled on a macOS permission prompt. [Slot coverage](../data/site/coverage.csv) · [Panel coverage](../data/site/minds.json) · [Method](method.md#changelog)

In round 6’s open questions, models named 20 of 620 tracked coins and picked 17. Record follows 91 open-question majority picks. At the one-day horizon, 60 have scored returns and 31 are waiting for the target close. CLI replies sample model behavior. The memo establishes timing and byte integrity, while model provenance depends on the collection process. [Visibility export](../data/site/visibility.json) · [Record export](../data/site/record.json)

## Judging walkthrough

On the Board, find **New here? 3 minutes** below **Top picks by question**. Watch the demo, then follow the three numbered links. [Demo video](https://stonks-index.vercel.app/demo/stonks-index-demo.mp4)

1. **Read GPT’s Jupiter pick.** The link lands at **Full answer** for the round 6 Solana tokens question on Jupiter’s asset page. [Full answer](https://stonks-index.vercel.app/assets/jupiter-exchange-solana/#answer-2026-12-08-gpt/open-solana/2)
2. **Check the Solana receipt.** The link opens round 6 on Proof. Follow **Transaction** to the Solana Explorer or select **Verify** to compare the published answers with the finalized memo. [Round 6 proof](https://stonks-index.vercel.app/proof/#2026-12-08)
3. **Download CSVs and get the feeds.** Open Data for `picks.csv`, `coverage.csv`, the JSON and RSS feeds, and `llms.txt`.

### Demo recording plan

Regenerate the captioned MP4 with `bun run demo-video` on a Mac with Google Chrome and ffmpeg installed. The recording plan runs 2:19. Rehearse with **Round 5 · 7 Dec 2026 · devnet**.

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

- **Board** with the Solana tab, Jupiter’s GPT marks and the agreement detail expanded.
- **Jupiter** with the Solana safety disclosure, CoinGecko credit and a full GPT answer that picked Jupiter for the Solana tokens question.
- **AI visibility** with Jupiter’s search result and model counts, plus **Data** with the JSON, CSV and `llms.txt` links.
- **Record** with scored one-day returns and pending horizons visible in **Majority pick outcomes**.
- **Proof** with the devnet label, transaction link and actual verification result.

## Submission checklist

- [x] The live demo, downloads and in-browser proof work on the public site.
- [x] The demo video plays from the site.
- [x] The release secret scan passes on the repository history and the browser export.
- [ ] Sign in on the hackathon site (wallet, Google or email link), then Register.
- [ ] Make the repository public and add its URL. The form needs at least one link (GitHub, live demo or video), so the live demo and video are enough without it.
- [ ] Submit Project before **Tuesday, 8 Dec 2026 at 21:00 UTC (4:00 pm ET)**. Edits are allowed until submissions close.
- [ ] Optional mainnet switch. Fund the signer so new commitments can use mainnet.
