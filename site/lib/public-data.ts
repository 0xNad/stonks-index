import { BADGE_INDEX_FILE, BADGE_URL_PATTERN } from "../../src/core/badges";
import { FEED_JSON, FEED_RSS, FEED_SCHEMA } from "../../src/core/feed";
import { COVERAGE_CSV, COVERAGE_CSV_SCHEMA, PICKS_CSV, PICKS_CSV_SCHEMA } from "../../src/core/public-csv";

export const projectSummary = "Stonks Index tracks what a panel of AI models recommends buying.";
export const projectDescription = `${projectSummary} It measures agreement, coverage and how past majority picks performed.`;
export const updateTime = "Updated after the daily 14:00 UTC round is read, scored and published.";
export const schemaRule = "A schema string changes when a field’s meaning changes.";
export const proofPath = "/proof/";
export const marketAttribution = "Powered by CoinGecko";
export const dexAttribution = "On-chain data provided by GeckoTerminal";

const feedUrl = "https://stonks-index.vercel.app/feed.json";
// Feed rounds are already ordered newest first.
export const curlExample = `curl -fsS ${feedUrl} |
  jq '
    [first(.rounds[] | select(.readingReady)) |
      .questions[] | .id as $question | .picks[] |
      select(.agreement.count > 0) | {question: $question, ticker, agreement, mindshare}]
    | sort_by([-.agreement.count, -(.mindshare // -1)])[:3]'`;

export const fetchExample = `type FeedPick = {
  ticker: string;
  agreement: { count: number };
  mindshare: number | null;
};
type Feed = {
  schema: "${FEED_SCHEMA}";
  rounds: { readingReady: boolean; questions: { id: string; picks: FeedPick[] }[] }[];
};

const response = await fetch("${feedUrl}");
if (!response.ok) throw new Error(\`Feed HTTP \${response.status}\`);
const feed: Feed = await response.json();
if (feed.schema !== "${FEED_SCHEMA}") throw new Error("Unsupported feed");
const latest = feed.rounds.find(round => round.readingReady);
const picks = (latest?.questions ?? [])
  .flatMap(({ id, picks }) => picks.map(({ ticker, agreement, mindshare }) => (
    { question: id, ticker, agreement, mindshare }
  )))
  .filter(pick => pick.agreement.count > 0)
  .sort((a, b) => b.agreement.count - a.agreement.count || (b.mindshare ?? -1) - (a.mindshare ?? -1))
  .slice(0, 3);
console.log(picks);`;

export const publicDataCatalog = [
  { file: "home.json", description: "Latest board, Index, agreement and changes." },
  { file: "assets.json", description: "Asset mentions, market context and forward returns." },
  { file: "minds.json", description: "Model behavior, repeatability and answer coverage." },
  { file: "record.json", description: "Majority pick target closes, price status, returns and sample counts." },
  { file: "snapshot.json", description: "Weekly picks, changes and model summaries." },
  { file: FEED_JSON, description: "Round history with the Index and open-question majority picks." },
  { file: FEED_RSS, schema: "RSS 2.0", description: "One RSS item per round with the leading picks." },
  { file: PICKS_CSV, schema: PICKS_CSV_SCHEMA, description: "Resolved picks by answer sample. Majority means the model picked the asset in more than half of its analyzed answers to that question." },
  { file: COVERAGE_CSV, schema: COVERAGE_CSV_SCHEMA, description: "Scheduled, answered, analyzed, held, unread and missed counts by round, question and model. Unread answers count as answered." },
  { file: "visibility.json", description: "Token naming and picks across published rounds, plus attention movers between matched rounds." },
  { file: BADGE_INDEX_FILE, description: `Latest round’s badge IDs and messages. Badge SVGs follow ${BADGE_URL_PATTERN}.` },
] as const;

export interface PublicDataFile {
  file: string;
  description: string;
  schema: string;
  bytes: number;
}

export function llmsText(files: readonly PublicDataFile[]): string {
  return [
    "# Stonks Index", "", projectDescription, "", updateTime, schemaRule, "",
    ...files.map(({ file, schema, description }) => `- /${file} (${schema}) — ${description}`), "",
    `Credit market data as “${marketAttribution}” and DEX observations as “${dexAttribution}”.`,
    `Verify the Solana commitment to the original answers at ${proofPath}. Readings are derived from those answers.`,
    "See /data/ for file sizes and fetch examples.", "",
  ].join("\n");
}
