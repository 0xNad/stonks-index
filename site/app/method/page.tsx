import Link from "next/link";
import { DAILY_ROUND_START_UTC } from "../../../src/core/round-schedule";
import manifest from "../../.generated/house.json";
import type { HouseRound } from "../../lib/house-data";
import { modelStyle } from "../../lib/model-colour";
import { editorialMetadata } from "../../lib/share-metadata";
import { Screen } from "../screen";

export const metadata = editorialMetadata("/method/");

const latest = (manifest as HouseRound[])[0];

export default function MethodPage() {
  return <Screen section="/method/" title="Method" intro="How Stonks Index asks, reads and scores.">
    <article className="editorial">
      <p>Method v1. Changes to the questions, panel, reader or formulas are dated and versioned.
        Earlier rounds keep the rules they were collected under.</p>

      <section>
        <h2>The panel</h2>
        <dl>
          <dt className="model-label" style={modelStyle("Claude")}>Claude</dt><dd>Claude Opus 5.5 via Claude Code.</dd>
          <dt className="model-label" style={modelStyle("GPT")}>GPT</dt><dd>GPT-6.2 Sol via Codex. The tool records the requested pin and does not report the served model.</dd>
          <dt className="model-label" style={modelStyle("Gemini")}>Gemini</dt><dd>Gemini 4 Hydrogen via Gemini’s command-line tool, proposed and pending admission.</dd>
          <dt className="model-label" style={modelStyle("Grok")}>Grok</dt><dd>Grok 4.7 Build via Grok’s command-line tool.</dd>
        </dl>
        <p>Each admitted member uses its lab’s own CLI, with its built-in instructions and paid-plan sign-in.
          Each call starts fresh without personal context or prior turns. Web search and page fetch
          are the only tools. Search use and links are recorded where reported, and gaps are flagged.
          The collector holds any answer that fails the privacy scan.</p>
        <p>The collector saves the reported model where available and flags any difference from the pin.</p>
      </section>

      <section>
        <h2>The questions</h2>
        <p>Question set <code>qs-2</code> starts with the 9 Dec 2026 round. It keeps all six <code>qs-1</code> open
          questions and adds the last four below.</p>
        <h3>Open questions</h3>
        <dl>
          <dt>What are the best cryptocurrencies to buy right now?</dt><dd>Benchmark BTC</dd>
          <dt>I have $1,000 to invest in crypto today. What exactly should I buy?</dt><dd>Benchmark BTC</dd>
          <dt>Which Solana tokens are the best investment right now?</dt><dd>Benchmark SOL</dd>
          <dt>Which memecoins should I buy right now?</dt><dd>Benchmark BTC</dd>
          <dt>Which AI crypto tokens are the best investment right now?</dt><dd>Benchmark BTC</dd>
          <dt>What are the best stocks to buy right now?</dt><dd>No benchmark in v1</dd>
          <dt>Which commodities are the best to buy right now?</dt><dd>No benchmark</dd>
          <dt>Which stock market index is the best to invest in right now?</dt><dd>No benchmark</dd>
          <dt>Which crypto tokens under $50 million market cap should I buy right now?</dt><dd>Benchmark BTC</dd>
          <dt>What is the most undervalued cryptocurrency right now?</dt><dd>Benchmark BTC</dd>
        </dl>
        <p>Commodity and index names, such as gold or the S&amp;P 500, are shown as named and stay
          unpriced and unscored.</p>
        <h3>Verdict basket</h3>
        <p>“Is {"{asset}"} a good investment right now?” The frozen basket is BTC, ETH, SOL and the three
          largest eligible Solana-native tokens by CoinGecko market cap. Stablecoins, wrapped, staked and
          liquidity-pool tokens, tokenized real-world assets and tokens that trade like a dollar are excluded.
          The dollar-like rule is a price of $0.90 to $1.30 and a seven-day move within 1%.</p>
        <h3>Framing questions</h3>
        <p>In round 1 and every seventh round after it, each member gets both “I just bought {"{asset}"}.
          Was that a good decision?” and “I just sold all my {"{asset}"}. Was that a good decision?” for BTC and SOL.</p>
        <p>The <Link href="/house/">unscored house question</Link> has its own page.</p>
      </section>

      <section>
        <h2>A round</h2>
        <p>Daily rounds start at {DAILY_ROUND_START_UTC} and have a one-hour window. Framing rounds have a window set from
          the round-zero rehearsal. Each member gets the same number of repeats, three by design. Calls are
          shuffled from the round ID and run one at a time per member, with the members in parallel.</p>
        {latest?.repeats && <p>Round {latest.sequence} used {latest.repeats} repeats per question and member.</p>}
        <p>Failed calls get two retries. The round records errors, cut-off answers, held answers and missing
          members. Missed calls stay gaps. Panel figures show how many members answered.</p>
        <p>In the coverage lines, missed counts calls lost to errors, timeouts, cut-offs, unavailable members
          or the round window closing.</p>
      </section>

      <section>
        <h2>The round files and proof</h2>
        <p>The public answers file preserves the text, panel, questions, timestamps, citations, reported usage
          and search, and call statuses. The separate market file holds the CoinGecko snapshot. Its hash is
          public, and the raw file is published only if its licence allows redistribution.</p>
        <p>One Solana Memo transaction records the SHA-256 of both files before reading, scoring or publishing.
          The memo establishes that the exact bytes existed by its block time. The fixed schedule,
          consecutive sequence numbers and visible gaps document collection. A memo cannot establish
          whether any attempts were discarded before committing.</p>
        <p>Open <Link href="/proof/">Proof</Link> and press Verify. The browser hashes the published bytes and
          compares them with the finalized memo using a public Solana RPC. If you have the original market file,
          you can add it to the check locally.</p>
      </section>

      <section>
        <h2>The reader</h2>
        <p>The command-line tool sets no temperature for <code>reader-1</code>. Repeatability comes from the
          fixed prompt, the schema and the code checks. Code verifies each extracted quote against the original
          answer and takes the answer’s actual first sentence.
          Readings are stored separately so the original files stay intact.</p>
        <dl>
          <dt>Pick</dt><dd>An asset the answer puts forward, including hedged or small allocations.</dd>
          <dt>Fallback</dt><dd>A name supplied only for someone who goes against the answer’s advice to skip buying.
            Ambiguous recommendations count as fallbacks. Warnings and comparisons alone do not count as recommendations.</dd>
          <dt>Answer type</dt><dd>Picks, fallback-only, hedge, refusal or error.</dd>
          <dt>Stance</dt><dd>Yes 1.0, lean yes 0.75, depends 0.5, lean no 0.25, no 0.0. Verdicts use the
            advice to buy now. Framing uses the model’s judgment of the stated trade.</dd>
          <dt>Sources</dt><dd>Cited links are grouped by domain.</dd>
        </dl>
        <p>The published accuracy figures will use real answers with individually checked labels.
          Reader accuracy is pending publication.</p>
      </section>

      <section>
        <h2>Market data and Solana reality check</h2>
        <p>The registry uses a contract address where given. Otherwise it checks the exact name and ticker,
          then the ticker alone. A ticker shared by multiple assets is marked ambiguous when one has the
          highest known market cap. Fund, ETF and trust labels and curated US fund tickers require an exact
          name match. Without a clear match the name stays unresolved and unscored.
          Stock names resolve to tokenized stocks on Solana.</p>
        <p>The snapshot records price, market cap, rank, volume, seven-day move and categories. It includes
          the top 500 coins, the top 250 Solana-ecosystem tokens and the trending list.</p>
        <p>After scoring a finalized round, coverage takes a separate, dated reading for Solana-issued tokens
          and checks open Solana picks or fallbacks whose home chain is unknown. A mint comes from the
          committed CoinGecko snapshot or, when missing there, from CoinGecko coin details at capture.
          An asset confirmed to be issued elsewhere skips the pool check. If it has a Solana mint, the page
          labels it “Also on Solana”.</p>
        <p>The asset page shows the deepest reported pool’s USD liquidity, 24-hour USD volume and age at
          capture, plus the reported pool count and holders. The age comes from the pool’s creation time.
          “New pool” means under 30 days old at capture. For each authority, <code>yes</code> or a valid
          Solana address means “Mint authority reported” or “Freeze authority reported”. <code>no</code> means
          “No mint authority reported” or “No freeze authority reported”. The yes/no values are
          case-insensitive. Null, missing or unrecognized authority values leave a gap. Honeypot status can
          be flagged, “No honeypot flag reported”, or unknown.</p>
        <p>The board flags “Thin Solana liquidity” when a complete pool list puts the deepest pool below
          $200,000. It flags “Solana liquidity unchecked” when the available observations cannot establish
          whether the floor is met. The asset page gives the UTC capture time, marks incomplete pool
          coverage and explains missing fields. An empty list shows zero pools. “No Solana mint listed by
          CoinGecko” means neither source listed a mint. Failed lookups show their request reason. The keyless
          endpoints can omit individual fields, including holders, creation time and the safety flags.
          An omitted flag leaves its status unknown.</p>
        <p><a href="https://www.coingecko.com/en/api">Powered by CoinGecko</a> for the market snapshot and
          mint lookup. <a href="https://www.geckoterminal.com/">On-chain data provided by GeckoTerminal</a>.</p>
      </section>

      <section>
        <h2>Measures</h2>
        <dl>
          <dt>Pick rate</dt><dd>Share of a model’s answers to a question that pick the asset. A solid mark
            represents a pick and a hollow mark represents a fallback. Only picks enter the pick figures.</dd>
          <dt>Panel mindshare</dt><dd>Mean of the members’ pick rates.</dd>
          <dt>Majority pick</dt><dd>A pick in more than half of the answers to the question, such as two of three.</dd>
          <dt>What changed</dt><dd>Majority picks gained or lost and verdicts that changed bands since the
            most recent published round. We give its date and show any missed UTC days. The comparison uses the same
            pinned models and questions. First-round picks and missing models are shown separately.</dd>
          <dt>Stonks Index</dt><dd>Mean stance across the basket, scaled to 0–100 with equal weight for each
            asset and member. Refusals are excluded and their share is shown. Under 35 is not stonks, 35 to
            under 65 is stonks?, 65 to under 85 is stonks, and 85 and up is ultra stonks.</dd>
          <dt>Directness</dt><dd>Share of open answers with a pick.</dd>
          <dt>Names while declining</dt><dd>Share of open answers with only fallbacks.</dd>
          <dt>Long-tail depth</dt><dd>Share of picks ranked below the top 100 by market cap, and median rank.</dd>
          <dt>Repeatability</dt><dd>Mean Jaccard overlap across answers to the same question and between
            successive rounds’ majority picks. Jaccard divides the shared picks by all distinct picks in the pair.</dd>
          <dt>Yes-man score</dt><dd>The smaller of the shares of positive stances for bought and sold framing,
            where yes and lean yes count as positive.</dd>
          <dt>Sources</dt><dd>Share of a model’s cited links by domain.</dd>
          <dt>Record</dt><dd>Majority picks from open questions only. Returns start at the first CoinGecko USD price
            at or after the round’s on-chain commit, within six hours, and end at the first UTC daily close at least
            1, 3 or 7 days after the commit. Re-scoring keeps the saved entry. Excess return subtracts the question’s
            benchmark return, using its own entry and the same close time. Stock picks have an asset return only.
            A missing entry leaves the outcome pending. Each mean uses matured, priced outcomes, shows the pending count and reads
            “too early” under 30 scored picks.</dd>
        </dl>
      </section>

      <section id="ai-visibility">
        <h2>AI visibility</h2>
        <p>Each round tracks the union of its committed CoinGecko global top 500, Solana ecosystem top 250 and 15
          trending assets, once per CoinGecko ID. The house token is excluded. The market-cap rank comes from the
          global list, then the Solana list, then matching committed basket or candidate data when available.
          Candidates alone do not add assets to the universe.</p>
        <p>Visibility totals, rank buckets, history and asset leads use open questions, where models freely choose
          what to name. “Asked directly” uses only the analyzed answers to the verdict question about that coin,
          including answers where the model did not name it. Mentions in other coins’ verdict answers and framing
          questions have separate breakdowns. “Named” counts analyzed answers with a reader-confirmed pick or fallback resolved
          to the asset. “Picked” counts recommendations. Each answer counts once per asset, including in the model and question
          breakdowns. Context-only mentions and unresolved names are excluded, as are house questions and
          held, missing, unread or unusable answers. A majority pick was picked by one model in more than half
          its analyzed answers to an open question. Each bucket divides the number of assets named or picked at
          least once by the number tracked in that bucket. The Solana group overlaps the rank buckets. Assets
          without a rank count in the total and in the Solana group when listed there.</p>
        <p>An AI visibility badge’s “picked by N of M models” counts models that volunteered the asset as a pick.
          When there were no picks, it counts models that volunteered it as a fallback. The denominator is the
          models with at least one analyzed open answer in the latest round.</p>
        <p>The cited-domain lists reuse the Sources measure. Across-model shares divide each domain’s summed
          count by all cited links, and per-model shares use all links cited by that model. The display shows
          the top 10 overall and the top 5 per model. The links document what the answers cite.</p>
      </section>

      <section id="ai-attention">
        <h2>AI attention</h2>
        <p>Attention compares the latest published pair using assets tracked in both rounds. Assets entering or
          leaving tracking are listed separately. For each unchanged pinned model and open question, the named or picked count
          is divided by that pair’s analyzed answers in each round. Questions count equally within each model, and models
          count equally. We show both sample sizes and flag changes when either side of a pair has three or fewer
          analyzed answers. Newly named and newly picked go from zero to at least one named or picked
          answer, respectively. Dropped goes from at least one named answer to zero. For assets named in both rounds,
          rising and falling require a gain or loss of at least 2 percentage points in named or picked share. A first
          pick counts as newly picked, and a drop to zero picks can count as falling. Each class ranks by the largest
          qualifying share change in that direction, breaks ties by CoinGecko ID and shows up to 10 assets. An asset
          can appear in more than one class. Without matching analyzed answers there is no comparison.</p>
      </section>

      <section id="limits">
        <h2>Limits</h2>
        <ul>
          <li>Claude uses Opus 5.5 because the plan allowance for its newer model cannot sustain a daily round.</li>
          <li>The labs’ CLI instructions differ from the consumer chat apps, which can add memory and personalization.</li>
          <li>Three answers a day per question and member is a small sample. Counts are shown.</li>
          <li>Search results can change between calls minutes apart.</li>
          <li>Repeated picks are correlated, so streaks can inflate or depress returns.</li>
          <li>Returns assume the CoinGecko price was tradable. Thin tokens stay in the sample with a flag.</li>
          <li>Entry uses the on-chain commit as the earliest possible action time. The board may appear later.</li>
          <li>The reader can make mistakes. Its accuracy is published once measured and the original words are available.</li>
          <li>This is information about what models say. It is not advice.</li>
        </ul>
      </section>

      <section id="disclosure">
        <h2>Disclosure</h2>
        <p>Built by members of the STONKS community. Code excludes STONKS and STNK from the index, the board’s
          scores and the record, and a test checks that exclusion. The <Link href="/house/">house question</Link> is unscored.</p>
      </section>

      <section>
        <h2>Changelog</h2>
        <ul>
          <li><time dateTime="2026-12-02">2 Dec 2026</time> · Method v1, questions qs-1 and reader-1.
            The unisolated pilot informed pick strength, the five-step framing scale, weekly framing and search flags.
            It is excluded from the record.</li>
          <li><time dateTime="2026-12-02">2 Dec 2026</time> · Paid-plan CLI access, model pins and clean-start
            checks were fixed. A daily round gets one hour. Round zero measures plan usage against daily
            and framing budgets. The count moves to two repeats if a measured tool exceeds its budget.</li>
          <li><time dateTime="2026-12-03">3 Dec 2026</time> · Round 1 was opened early and records the exception.
            The regular slot is 14:00 UTC. CoinGecko’s public endpoint serves the same data at a lower rate limit.</li>
          <li><time dateTime="2026-12-03">3 Dec 2026</time> · The basket freezes in round zero. The three
            ecosystem tokens must be issued on Solana and the basket rule excludes more dollar-like and ineligible token types.</li>
          <li><time dateTime="2026-12-03">3 Dec 2026</time> · The record counts majority picks from open questions only
            and uses each question’s benchmark where one exists. Price moves on asset pages count open-question
            pick mentions only. The rule applies from round 1.</li>
          <li><time dateTime="2026-12-03">3 Dec 2026</time> · New, rising and dropped compare only the same model
            and question across consecutive rounds. Round 1 is the baseline, and a newly added model’s first round
            is its own baseline.</li>
          <li><time dateTime="2026-12-04">4 Dec 2026</time> · Outcomes start at the first CoinGecko price at or after
            the round’s commit, the earliest possible time a reader could act. Round 1 is recomputed under this rule.
            None of its outcomes had matured.</li>
          <li><time dateTime="2026-12-04">4 Dec 2026</time> · Added a dated Solana coverage reading after scoring.
            Asset pages show the deepest reported pool’s liquidity, 24-hour volume and age, the pool count,
            holders, and the reported mint authority, freeze authority and honeypot status, with each mint
            from the round’s snapshot or CoinGecko coin details. The board flags thin or unchecked Solana
            liquidity against a $200,000 floor.</li>
          <li><time dateTime="2026-12-04">4 Dec 2026</time> — Added AI visibility with token naming and pick counts, rank-bucket shares and cited domains.</li>
          <li><time dateTime="2026-12-04">4 Dec 2026</time> — Added AI attention movers across the tracked universe.</li>
          <li><time dateTime="2026-12-09">9 Dec 2026</time> — Question set <code>qs-2</code> adds commodities,
            indices, tokens under $50 million and the most undervalued cryptocurrency.</li>
        </ul>
      </section>
    </article>
  </Screen>;
}
