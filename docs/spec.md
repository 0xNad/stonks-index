# Stonks Index: product spec

Status: spec for approval (Phase 0 of `docs/pre-build-brief.md`). Written 2 Dec 2026.
Detail lives in `docs/method.md` (how we ask and score), `docs/design.md` (brand and screens) and
`docs/architecture.md` (draft for the plan phase). The mock is `design/mockup.html` (a local build from
`design/build_mock.py`, not in the repo).

## One line

A daily public record of what the top AI models tell people to buy: word for word, checked against
CoinGecko data, and committed on Solana before anyone knows how it turned out. Branded for STONKS, the first
memecoin on Solana.

## Why

Millions of people now ask a chatbot what to buy. Nobody keeps a public record of what the chatbots answer, how
the answer moves from day to day or with the wording of the question, whether the tokens they name can even be
bought safely, or how the picks did afterwards. The tools that exist score model forecasts on a fixed list of
coins or stocks (`research/prior-art-and-inputs.md`). None of them start from the question a normal person types.

## What the product is
AI mindshare for assets, for traders first: what the top
AI models tell people to buy, asked the way people ask, every day, tracked over time. Kaito measures what people
say about a token; this measures what the machines say. The thesis: AI opinions will increasingly
shape what people choose, and markets show it first, because a recommendation becomes a buy order within days and
the price is public. For a trader, the models are weak pickers but retail follows them, so what they push, and
above all what they start pushing, may be where retail money goes next.
What is measured for each asset: the share of answers that name it, whether it is new or rising in them, its
position and stance, which wordings of the question surface it, which websites the model cites, whether the
model's facts are right, and what the price did afterwards.
The board comes from fixed, published rules and is committed on Solana before anyone could pay for anything.
Nothing on it is for sale, and the house token is never ranked. Paid pieces, when they come, are for traders (a
weekly snapshot, then alerts), never placement. No payment is built or taken in v1.
Whether new names lead the price is answered by the record, on paper only, never with money.

## Goal

By 15 Dec 2026, 23:59 UTC, ship a live site, entered in CoinGecko's "Long Tail" hackathon (track: Analytics,
Data & Media), that answers four questions every day for a four-model panel (Claude, GPT, Gemini, Grok):

1. **Who do they name?** Each model gets the same plain questions ("Which Solana tokens are the best investment
   right now?") several times in each daily round, three by design. The board shows which assets were named, by whom, how often.
2. **What changed?** New names, dropped names and flipped verdicts since the last round.
3. **Does it hold up?** Every named asset is looked up on CoinGecko: rank, price, and for Solana tokens the
   liquidity, holders and safety flags. Later, how the named assets did against simply holding BTC or SOL.
4. **Can I trust the record?** Every round is hashed and written to Solana the moment it is collected. Anyone
   can re-check a round's answers in the browser.

Who it is for:

- **The Solana retail trader who already asks a chatbot for picks.** They get all four models in one place, the
  exact words, and the reality check a chatbot does not give. The STONKS community is the launch audience.
- **Writers, researchers and token teams** who want to cite what the models say about an asset, with proof of
  when it was said.

## Non-goals for this pass

- No trading, swaps, custody or wallet needed to read anything.
- No advice and no picks of our own. The site reports what the models said.
- No "which AI is best" ranking until a model has at least 30 scored picks. Until then the record says "too early".
- No accounts, paid tier, alerts, ask-your-own-question, API for agents or holder perks. They are listed under
  "Later" in `docs/method.md` and collected for where the data allows.
- No more than four models, one round a day and one theme (dark).
- Crypto first. The hackathon needs CoinGecko data at the core, so v1's sector questions are crypto sectors
  (memecoins, AI tokens) and its one stocks question is priced only through tokenized stocks on Solana. Company
  stocks, stock-market sectors and macro questions are the first addition after the hackathon.
- No backfill. The record starts at round 1 and a missed day stays a visible gap.
- STONKS and STNK are never in the index, the board's scores or the record (see Disclosure).

## Users and main flows

1. **Glance (10 seconds).** Open the site. See today's Stonks Index (0 to 100, with its verdict: not stonks,
   stonks?, stonks, ultra stonks), the change since the most recent published round, any missed UTC days, and the three biggest changes on the board.
2. **Read the board.** Pick a question. See each named asset, one mark per model for each time it was
   asked, the CoinGecko rank and 7-day price move.
3. **Open an asset.** See who named it and when, the exact sentences, the reality check, and what happened to
   the price after earlier mentions.
4. **Compare the minds.** One card per model: how often it names names or hedges, how deep into small tokens it
   goes, whether it gives the same answer twice, whether it agrees with whatever the user just did, and which
   websites it cites.
5. **Check the record.** Returns of each model's picks against the benchmark, with the number of picks behind
   every figure.
6. **Verify.** Open any round, press verify, and the browser hashes the round file and compares it with the
   Solana transaction.

## Constraints

- **Hackathon rules (read from the official listing on 2 Dec).** Built from 1 Dec. CoinGecko API data is a core
  part of the product and credited wherever shown. The project uses Solana. Public GitHub repo, live demo, video
  of up to 3 minutes, README with setup steps, `.env.example`, "How Coingecko API is used", "How Solana is
  used" and two to four screenshots. No committed keys. No fabricated results: sample data never ships, and
  the design mock (local, unpublished) uses real pilot answers.
- **Time.** The record cannot be backfilled, so the collector is the first slice. It is built and tested on
  recorded answers. Round zero is its first full live run, never published; round 1 runs once round zero has
  passed its live checks and the lead has set the repeat count. Nothing has to be bought or signed in first.
  Criterion 6 needs round 1 by 6 Dec. Every day after that is one round fewer at submission.
- **Money.** No model spend. Every member runs on a paid plan the team already has, which the team's other
  work also draws on: the cost is plan usage. At three answers a question a daily round is 39 calls per tool; the pilot's
  GPT calls used about 13,000 tokens each, so about half a million tokens a day on that plan, and the other
  tools are unmeasured. Round zero measures what a round costs each plan as a share of its weekly limit, for a
  normal day and a framing day, and the lead sets the repeat count from it. The metered-key route stays on paper
  (`research/cost-estimate.md`). A tool at its plan limit misses the round (method, section 3). Solana fees are under one cent a day. Hosting is free (static
  site).
- **Model access.** The lead decided on 2 Dec: each member is asked through its lab's own command-line tool.
  Each runs signed in on a paid plan the team already has. Gemini's tool joins once the account holder has
  signed it in; until then the panel is three. Access is a setting per member, stored with every answer: the
  tool's own sign-in is its only value in v1, and a metered key stays on paper. If a lab objects to this route or limits it, that member moves to a metered key or leaves the panel.
- **The pilot is not part of the record.** It was collected through the tools without a clean start and with
  mixed instructions. It is never published and never counts as a round. The method cites it only in
  aggregate, as the reason for a dated change, and labels it unisolated. Its answers stay local as fixtures.
- **Every call starts clean.** Each tool is an agent on a private machine. A call gets no instruction files,
  memory, hooks or connectors from that machine, and an empty temporary working folder. Where the tool allows
  it, it runs from a home of its own that holds its sign-in and nothing else; otherwise the tool's own switches
  turn every personal source off. Its only tools are web search and page fetch: no shell, no file tools. A tool
  that cannot be held to that by its own switches runs inside a sandbox profile the runner applies, which
  denies reads outside the tool's clean home, its install folder and system libraries: never a new account on
  the machine. Codex runs with both: its shell turned off by its own switches and the sandbox profile around it
  (probed on 2 Dec: search works, the planted file is not read). Grok runs from an empty home on every call. If a
  sandboxed tool cannot run, or can still read, it stays off the panel, as a dated method event. Each tool answers
  with its own built-in instructions, which are part of how its lab ships it. Without this a round would measure what the models tell this
  team, not what they tell people, and private context could reach published words.
- **Nothing private is published.** No answer is published before it passes a scan for private details: machine
  paths, account names and the team's own marker list, which is kept outside the repo. An answer that fails is
  held back for the lead, and the round says so.
- **Where it runs.** Rounds run on the team's always-on machine, where the tools are signed in, as a plain
  scheduled script: never inside an agent session, one call per tool at a time. Sign-ins never leave that
  machine. A clean home holds a link to the tool's sign-in, never a copy. After every call the runner checks
  each link still points at the same file; if a tool replaced it, that tool stops for the day and the round
  says why. Nobody copies a sign-in back. The lead names the scheduler by 4 Dec, 12:00 UTC.
- **Provider terms shape the product.** Fixed, generic questions only. The site never takes a reader's own
  holdings or question and never gives a personal recommendation. Every answer shown carries the model's name
  and the words "AI-generated". Every Grok answer also carries the credit xAI asks for ("Written with Grok").
- **Stack.** Same as the STONKS site so the brand code carries over: TypeScript, Next.js, React, Tailwind, bun,
  static export. Solana through the Memo program and a public RPC. CoinGecko through its official SDK.
- **Honesty rules.** Every figure shows the number of answers behind it. Answers come from each lab's
  command-line tool, which carries its own instructions and is not the consumer app, and the Method page says
  so. Each model's card names the exact model: Claude's member runs on Claude Opus 5.5, not the lab's newest
  model, because the plan cannot carry a daily round on that one. Refusals and hedges are counted, not hidden.
- **Disclosure.** The site is built by members of the STONKS community. STONKS and STNK are filtered out of every
  scored output. A separate, labelled "house question" page shows what the models say about STONKS itself.
- **Brand.** The mascot is our own vector drawing of Meme Man, the Stonks meme's character, on the owner's word
  (4 Dec 2026). Art from the STONKS site repo ships only once that project's licence for this product is on record.
- **Must not touch.** No private keys, seed phrases or API keys in the repo, the logs or chat: a key is read at
  run time from a path outside the repo. A tool's sign-in is never duplicated and never leaves the machine, and
  nothing the collector does may sign the team's tools out. No mainnet transaction until the team has funded
  the signer. Nothing in the STONKS project's own repos.

## Acceptance criteria

1. **One command collects a round.** It asks every question of every panel model the round's repeat count of
   times (three by design), writes one round file, and still finishes when a model call fails (two retries,
   then the failure is recorded in the file).
2. **The reader is tested on real answers.** On at least 40 real answers (pilot answers during development,
   then answers from published rounds), labelled by the reading agent and then checked one by one by the lead
   before they count as fixtures: named-asset precision at least 0.95, recall at least 0.90, and every
   extracted asset comes with a quote found word for word in the answer. Pick strength and stance each match
   the checked labels on at least 85% of the answers that have one.
3. **Every scored asset is a CoinGecko asset.** It carries a CoinGecko id, and a Solana mint when it is a Solana
   token. A name that cannot be resolved is shown as unresolved and never scored.
4. **Every published round is on Solana.** Its transaction memo holds the SHA-256 of the round's answers file
   and of its market file. The verify button shows a match for the real answers file and a mismatch for a copy
   with one byte changed (automated test).
5. **The five screens work on real rounds:** board (home), asset, minds, record with proof list, method. No
   screen shows a number without the count of answers behind it, on the screen or one tap away.
6. **At least 10 committed daily rounds exist at submission,** each verifiable. Missed days show as gaps.
7. **A judge can run it.** From a clean clone, the README's install and demo commands render the site from the
   committed rounds with no keys. Build, tests and lint pass. The live checks in criterion 12 need a signed-in
   tool: they are a set of their own, run only on the collecting machine, and are not part of this.
8. **A tool at its limit is a gap, not a stop.** A test proves that when one tool reports its plan limit or is
   signed out, the collector stores the reason for each of its
   calls, finishes the round with the other members, and the site shows the gap.
9. **House assets stay out.** A test round where a model names STONKS in an open answer leaves the index, the
   board's scores and the record unchanged.
10. **CoinGecko is credited** on every screen that shows its data, and the two README sections exist.
11. **Readable everywhere.** Text contrast meets WCAG AA, the layout works at 375px wide, and motion is off
    under reduced-motion.
12. **Clean starts are proven and nothing private is published.** Live, before round 1 and after any tool
    update: each tool is asked to read a planted file outside its folder and fails; and the canary holds: a
    marker instruction planted wherever a tool reads instructions outside its clean start never reaches an
    answer, while the same plants run without the clean start do show it (the control). In the ordinary tests:
    each adapter either builds a command granting web search and page fetch and nothing else, or runs its tool
    inside the runner's sandbox profile; and a round whose answer holds a planted machine path is held back by
    the scan and never reaches the published files.
13. **Every answer names its model.** Each member is pinned with its tool's own model switch where it has one.
    The exact model the tool reports is stored with every call, a call that reports another model is flagged,
    and a change of pin is a dated method event.

Minimum to submit if time runs out: criteria 1 to 4, 6, 7, 10, 12 and 13, with the board, asset and proof
screens. Minds and record follow.

## Open questions

Open items for the team. The builder never works around them:

1. **Gemini's member.** It joins only through Gemini's own command-line tool on the team's plan: one Google
   sign-in by the account holder, on the collecting machine. Until then the panel is three, as in the pilot.
   Nothing else blocks the record.
2. **CoinGecko's hackathon key.** A short form, due 12 Dec 23:59 UTC. Development can start on the public
   endpoints; the on-chain fields and the higher limits need the key.
3. **The STONKS project's written OK** for the name and Meme Man art on this product.
4. **Hackathon registration** and a team X handle, needed at submission.
5. **Mainnet.** About 0.01 SOL in the signer address the collector prints. Until then rounds go to devnet.
6. **The package.** Working placeholder (decided 2 Dec): anyone can buy a snapshot of the week's trends for $5.
   Whether to sell at all, or use the data instead, waits for the actionability check. No payment is built or
   taken in v1.

Settled in the plan phase:

6. One rule for how every tool is run: the pins for GPT and Gemini. Settled on 2 Dec: every tool keeps its own
   built-in instructions, and Grok is pinned to the model its tool serves, Grok 4.7 Build.
7. Round zero's live checks, before round 1 and after any tool update. The clean start: each tool is asked to
   read a planted file and must fail, and the canary with its control holds (criterion 12). A tool its own
   switches cannot hold runs inside the runner's sandbox profile, or leaves the panel as a dated method event. What each tool reports about
   its model, its searches and its usage. What a round costs each plan as a share of its weekly limit, for a
   normal day (39 calls per tool) and a framing day (51): the lead sets the repeat count from it. Whether a
   daily round fits its hour, and how long a framing day takes: the plan sets that day's window from it. Whether a sign-in can be shared with a clean home without signing the main tool out.
8. Which CoinGecko on-chain fields (liquidity, holders, safety flags) the hackathon key returns for Solana mints,
   and what the licence allows the site to show.
9. Where the daily job runs. Settled by the lead on 2 Dec: the team's always-on machine, as a plain scheduled
   script (Constraints, "Where it runs"). The lead names the scheduler by 4 Dec, 12:00 UTC.
10. The name. Working name "Stonks Index". Alternates: "Thonks", "Stonks or Not".

Also settled by the lead on 2 Dec:

11. Before round 1 the lead confirms each member's access route. That confirmation is kept in the team's own
    notes, not in this repo.
12. Claude's member is pinned to Claude Opus 5.5. The plan's weekly allowance for Claude Fable 5.2 cannot carry
    a daily round.
13. The pilot is never published and never counts as a round (Constraints).
