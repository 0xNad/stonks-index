import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ASSET_PAYLOAD_FILE, ASSET_PAYLOAD_SCHEMA, isAssetId } from "../../src/core/asset-page";
import type { AssetPayload } from "../../src/core/asset-page";
import { BADGES_DIRECTORY } from "../../src/core/badges";
import type { BadgeIndex } from "../../src/core/badges";
import { jsonBytes } from "../../src/core/bytes";
import { dailyCard } from "../../src/core/daily-card";
import { FEED_ATTRIBUTION, FEED_JSON, FEED_RSS, FEED_SCHEMA, feedRss } from "../../src/core/feed";
import type { FeedPayload } from "../../src/core/feed";
import { dailyCardFile } from "../../src/core/home";
import type { HomeData } from "../../src/core/home";
import { solanaCoverageApplies } from "../../src/core/onchain-coverage";
import { readAssetPayload } from "./asset-data";
import { badgeSiteOrigin, readBadgeIndex } from "./badge-data";
import { siteDataDirectory } from "./build-data";
import { llmsText, publicDataCatalog } from "./public-data";
import type { PublicDataFile } from "./public-data";
import { answerTextDirectory, answerTextPath, tokenDetailPath, tokenDetailsDirectory } from "./static-details";
import type { FullAnswer, TokenDetail } from "./static-details";
import { readVisibilityPayload } from "./visibility-data";

// Older exports lack the board flag. Use the same round's published asset metadata when available.
function markLegacyRows(data: HomeData, source: string): boolean {
  const rows = data.board?.questions.flatMap(question => question.rows.flatMap(row =>
    row.solanaLiquidity === undefined ? [{ row, questionId: question.id }] : []));
  if (!rows?.length || !data.round) return false;
  const roundId = data.round.roundId;
  let assets: AssetPayload["assets"] = [];
  try {
    const payload = JSON.parse(readFileSync(join(source, ASSET_PAYLOAD_FILE), "utf8")) as AssetPayload;
    if (payload?.schema === ASSET_PAYLOAD_SCHEMA && Array.isArray(payload.assets)) assets = payload.assets;
  } catch { /* Older exports can lack an asset payload. */ }
  const chains = new Map(assets.filter(asset => asset?.market?.roundId === roundId)
    .map(asset => [asset.id, asset.market.homeChain]));
  for (const { row, questionId } of rows) {
    const asset = { id: row.asset.id, homeChain: chains.get(row.asset.id) };
    row.solanaLiquidity = solanaCoverageApplies(asset, questionId === "open-solana") ? "unchecked" : null;
  }
  return true;
}

function prepareFeeds(source: string, publicDirectory: string): void {
  const json = join(source, FEED_JSON);
  const rss = join(source, FEED_RSS);
  const hasJson = existsSync(json);
  if (hasJson !== existsSync(rss) || (hasJson && (!lstatSync(json).isFile() || !lstatSync(rss).isFile()))) {
    throw new Error("Expected both published feed files");
  }
  mkdirSync(publicDirectory, { recursive: true });
  if (hasJson) {
    copyFileSync(json, join(publicDirectory, FEED_JSON));
    copyFileSync(rss, join(publicDirectory, FEED_RSS));
  } else {
    // Older and empty checkouts have no published feed artifacts.
    const empty: FeedPayload = { schema: FEED_SCHEMA, attribution: FEED_ATTRIBUTION, rounds: [] };
    writeFileSync(join(publicDirectory, FEED_JSON), jsonBytes(empty));
    writeFileSync(join(publicDirectory, FEED_RSS), feedRss(empty, process.env.STONKS_SITE_ORIGIN));
  }
}

function preparePublicData(source: string, publicDirectory: string, generated: string): void {
  const files: PublicDataFile[] = [];
  for (const entry of publicDataCatalog) {
    const { file, description } = entry;
    const output = join(publicDirectory, file);
    if (file !== FEED_JSON && file !== FEED_RSS) {
      const input = join(source, file);
      if (!existsSync(input)) {
        rmSync(output, { force: true });
        continue;
      }
      if (!lstatSync(input).isFile()) throw new Error(`Expected published ${file}`);
      copyFileSync(input, output);
    }

    const bytes = lstatSync(output).size;
    const schema: unknown = "schema" in entry ? entry.schema : JSON.parse(readFileSync(output, "utf8"))?.schema;
    if (typeof schema !== "string" || !schema.trim()) {
      throw new Error(`Expected a schema string in ${file}`);
    }
    files.push({ file, description, schema, bytes });
  }
  writeFileSync(join(generated, "public-data.json"), jsonBytes(files));
  writeFileSync(join(publicDirectory, "llms.txt"), llmsText(files));
}

function prepareBadges(dataDirectory: string, publicDirectory: string, index: BadgeIndex | null): void {
  const output = join(publicDirectory, BADGES_DIRECTORY);
  rmSync(output, { force: true, recursive: true });
  if (!index) return;
  mkdirSync(output, { recursive: true });
  for (const { id } of index.badges) {
    const file = `${id}.svg`;
    const input = join(dataDirectory, "site", BADGES_DIRECTORY, file);
    if (!lstatSync(input).isFile()) throw new Error("Expected a published badge SVG");
    copyFileSync(input, join(output, file));
  }
}

function prepareDetails(dataDirectory: string, publicDirectory: string, index: BadgeIndex | null): void {
  const { assets } = readAssetPayload(dataDirectory);
  const [latest] = readVisibilityPayload(dataDirectory).rounds;
  const badges = new Map(index && index.roundId === latest?.roundId ? index.badges.map(badge => [badge.id, badge]) : []);
  const assetIds = new Set(assets.map(({ id }) => id));
  const answers = new Map<string, FullAnswer>();

  // One copy per public answer, even when several asset pages quote the same slot.
  for (const { quotes } of assets) for (const { roundId, slotId, answer } of quotes) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(roundId) || !/^[a-z0-9_-]+\/[a-z0-9_-]+\/\d+$/.test(slotId)) {
      throw new Error("Invalid public answer identifier");
    }
    const path = answerTextPath(roundId, slotId);
    if (answers.has(path) && answers.get(path)?.answer !== answer) throw new Error("Conflicting copies of a public answer");
    answers.set(path, { answer });
  }
  function writeDetail(path: string, value: TokenDetail | FullAnswer) {
    const output = join(publicDirectory, path);
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, jsonBytes(value));
  }

  for (const directory of [tokenDetailsDirectory, answerTextDirectory]) {
    rmSync(join(publicDirectory, directory), { force: true, recursive: true });
  }
  if (latest) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(latest.roundId)) throw new Error("Invalid visibility round identifier");
    for (const asset of latest.assets) {
      if (!isAssetId(asset.id)) throw new Error("Invalid visibility asset identifier");
      writeDetail(tokenDetailPath(latest.roundId, asset.id),
        { asset, hasAssetPage: assetIds.has(asset.id), badge: badges.get(asset.id) });
    }
  }
  for (const [path, answer] of answers) writeDetail(path, answer);
}

export function prepareHome(dataDirectory: string, siteDirectory: string): void {
  const source = join(dataDirectory, "site");
  const home = join(source, "home.json");
  const hasHome = existsSync(home);
  if (hasHome && !lstatSync(home).isFile()) throw new Error("Expected published home JSON");
  const bytes = hasHome ? readFileSync(home) : Buffer.from(
    JSON.stringify({ schema: "stonks-index/home/1", round: null, board: null } satisfies HomeData) + "\n",
  );
  const data = JSON.parse(bytes.toString("utf8")) as HomeData;
  if (data?.schema !== "stonks-index/home/1" || (data.board && !data.round)) throw new Error("Invalid home data");
  const publicDirectory = join(siteDirectory, "public");
  const cards = join(publicDirectory, "daily-cards");
  const svg = dailyCard(data);
  rmSync(cards, { force: true, recursive: true });
  if (svg && data.round) {
    mkdirSync(cards, { recursive: true });
    writeFileSync(join(cards, dailyCardFile(data.round.roundId)), svg);
  }
  const generated = join(siteDirectory, ".generated");
  mkdirSync(generated, { recursive: true });
  const output = markLegacyRows(data, source) ? JSON.stringify(data) + "\n" : bytes;
  writeFileSync(join(generated, "home.json"), output);
  prepareFeeds(source, publicDirectory);
  const badges = readBadgeIndex(dataDirectory);
  prepareBadges(dataDirectory, publicDirectory, badges);
  preparePublicData(source, publicDirectory, generated);
  prepareDetails(dataDirectory, publicDirectory, badges);
}

if (import.meta.main) {
  if (!badgeSiteOrigin()) console.log("STONKS_SITE_ORIGIN is unset. Badge embed snippets use relative URLs.");
  const siteDirectory = resolve(import.meta.dir, "..");
  prepareHome(siteDataDirectory(), siteDirectory);
}
