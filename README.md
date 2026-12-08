# Stonks Index

Stonks Index tracks AI models’ investing advice and preferences for traders and builders. Compare what models recommend, check how past picks performed as outcomes mature, and see whether the panel picks your token.

[Open the live Stonks Index](https://stonks-index.vercel.app) · [Watch the three-minute demo](https://stonks-index.vercel.app/demo/stonks-index-demo.mp4)

## For traders

- Start on [Board](https://stonks-index.vercel.app/) for majority picks, agreement by question and changes when consecutive rounds have comparable answers. Open the answer marks to see what each model said.
- Open [Assets](https://stonks-index.vercel.app/assets/) for full answers, cited sources, CoinGecko market context and dated Solana liquidity and safety checks where available.
- Use [Record](https://stonks-index.vercel.app/record/) for returns on open-question majority picks against BTC or SOL where a benchmark applies. The baseline’s first target closes fall on 5 Dec 2026. Returns need usable prices. [Maturity dates in the export](data/site/assets.json)

## For builders

Search by name, ticker or CoinGecko ID to see whether the panel named or picked your token, broken down by model and question. A name can be a recommendation or a fallback. [AI visibility](https://stonks-index.vercel.app/visibility/)

Use the versioned exports in bots, agents and dashboards. The feed carries committed rounds and their open-question majority picks. Visibility carries the tracked universe and token-level counts. Check the `schema` field and `readingReady` when ingesting either JSON file. [Data catalog](https://stonks-index.vercel.app/data/)

```js
const response = await fetch("https://stonks-index.vercel.app/feed.json");
if (!response.ok) throw new Error(`Feed HTTP ${response.status}`);
const feed = await response.json();
const latestReadRound = feed.rounds.find(round => round.readingReady);
console.log(latestReadRound?.questions);
```

```js
const response = await fetch("https://stonks-index.vercel.app/visibility.json");
if (!response.ok) throw new Error(`Visibility HTTP ${response.status}`);
const visibility = await response.json();
const [latest] = visibility.rounds;
if (latest?.readingReady) {
  console.log(latest.assets.find(asset => asset.id === "jupiter-exchange-solana"));
}
```

- [Picks CSV](https://stonks-index.vercel.app/picks.csv) has resolved recommendations by answer sample.
- [Coverage CSV](https://stonks-index.vercel.app/coverage.csv) has scheduled, answered, analyzed, held, unread and missed counts by round, question and model.
- [llms.txt](https://stonks-index.vercel.app/llms.txt) indexes the exports for agents, and the [RSS feed](https://stonks-index.vercel.app/feed.xml) summarizes each round.

## Verify it yourself

Open the [Proof page](https://stonks-index.vercel.app/proof/), find the round and click **Verify**. The browser hashes the published answer bytes and checks the finalized Solana memo. The default check leaves the market file unchecked. If you have the original market file, select it under **Check a market file** and verify again. You can also download **Answers JSON** and **Proof JSON** or inspect the memo via **Transaction**.

## How it works

The panel answers fixed investing questions in fresh calls through the labs’ own command-line tools. A signed Solana memo commits hashes of the answer file and a separate CoinGecko market snapshot. After finalization, a versioned reader extracts picks, fallbacks and stances and checks excerpts against the original text. The pipeline scores eligible picks from a post-commit price, captures dated Solana pool and token observations, and publishes the static site and data files. [Method](docs/method.md)

## Run it locally

With Git, Bun and Node.js installed, run these commands from the checkout and open the address printed by the demo.

```sh
bun install --frozen-lockfile
bun run demo
```

The demo builds and serves the static site from data committed at `HEAD`, with no keys. Clicking **Verify** uses a public Solana RPC from your browser. [Project commands](package.json)

## Attribution

Market data is [Powered by CoinGecko](https://www.coingecko.com/en/api). On-chain data is [provided by GeckoTerminal](https://www.geckoterminal.com/).

## Limits

The current export contains six devnet rounds from 3–8 Dec 2026. Claude, GPT and Grok all answered in the latest round. The operator runs collection. CLI answers can differ from personalized chat answers, reader labels can be wrong, and quoted prices can be hard to trade in thin pools. The board reports model output for research. [Coverage](data/site/minds.json) · [Limits and disclosure](https://stonks-index.vercel.app/method/#limits)

## Hackathon submissions

- [Solana Perps and Prediction Markets](docs/submission-solana.md)
- [CoinGecko × Superteam Long Tail](docs/submission.md)
