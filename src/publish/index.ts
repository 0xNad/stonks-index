import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { BADGE_INDEX_FILE, BADGES_DIRECTORY } from "../core/badges";
import { jsonBytes } from "../core/bytes";
import { RunError } from "../core/errors";
import { FEED_JSON, FEED_RSS, feedRss } from "../core/feed";
import { dailyCard } from "../core/daily-card";
import { dailyCardFile } from "../core/home";
import type { CoverageFile } from "../core/onchain-coverage";
import { COVERAGE_CSV, PICKS_CSV } from "../core/public-csv";
import { publicationOrigin } from "../core/public-origin";
import { SCORE_SCHEMA } from "../core/score-outcome";
import { VISIBILITY_FILE } from "../core/visibility";
import { scanFields } from "../guard";
import type { Guard } from "../guard";
import { answerAskTimes, loadCommittedRound, READER_VERSION } from "../reader";
import type { CommittedRound } from "../reader";
import { readRound, replayReadings, unreadByMember } from "../readings";
import type { RoundReadings } from "../readings";
import { ledgerProofFiles } from "../rounds/ledger";
import { scoreRound } from "../scores";
import type { Figure, RoundScores } from "../scores/types";
import { readJson, writeBytes, writeJson } from "../storage";
import type { Paths } from "../storage";
import { readCoverage } from "../storage/onchain";
import { writePublication } from "../storage/publication";
import { publishAssets } from "./asset";
import { publishBadges } from "./badges";
import { publishCsv } from "./csv";
import { publishFeed } from "./feed";
import { publishMinds } from "./minds";
import { publishRecord } from "./record";
import { publishSnapshot } from "./snapshot";
import { publishHome } from "./home";
import { publishedComparison, publishVisibility } from "./visibility";

export interface PublishRound {
  committed: CommittedRound;
  readings: RoundReadings | null;
  scores: RoundScores | null;
  scoresUnavailable: boolean;
  coverage: CoverageFile | null;
}

type ReaderModel = { model: string; route: "Claude Code" };
type StoredReadings = Omit<RoundReadings, symbol | "modelFileSha256"> & {
  modelFileSha256: string | null;
  readerModel?: ReaderModel;
};

function readerModelOf(value: { modelFileSha256: string | null; readerModel?: ReaderModel }) {
  if (typeof value.modelFileSha256 === "string" && /^[a-f0-9]{64}$/.test(value.modelFileSha256)) {
    return value.modelFileSha256;
  }
  const model = value.readerModel;
  if (value.modelFileSha256 !== null || !model || typeof model.model !== "string" || !model.model || model.route !== "Claude Code") {
    throw new RunError("Published readings need a valid reader pin");
  }
  return model;
}

async function checkScoreInputs(scores: RoundScores, readings: RoundReadings, round: CommittedRound) {
  // Before commit the scorer validates saved entries and inputs without fetching market data.
  const noPrices = async () => {
    throw new RunError("Score validation cannot fetch prices");
  };
  const expected = await scoreRound(readings, round, { priceHistory: noPrices, priceRange: noPrices },
    round.proof.blockTime * 1_000 - 1, new AbortController().signal, scores);
  const inputs = ({ entries, picks, assets, models, horizons }: RoundScores) => ({
    entries,
    models: models.map(({ memberId, model }) => ({ memberId, model })),
    horizons,
    picks: picks.map(({ horizons, ...pick }) => ({
      ...pick, horizons: horizons.map(({ days, closeAt }) => ({ days, closeAt })),
    })),
    assets: assets.map(({ assetId, mentions, points }) => ({ assetId, mentions, days: points.map(point => point.days) })),
  });
  if (!Buffer.from(jsonBytes(inputs(expected))).equals(jsonBytes(inputs(scores)))) {
    throw new RunError("Published score picks differ from the readings. Run score again");
  }
  const validFigure = (figure: Figure, count: number) => figure?.status === "scored"
    ? Number.isFinite(figure.value) && figure.count === count
    : (figure?.status === "pending" || figure?.status === "unavailable") && figure.value === null && figure.count === 0;
  const validUnread = (count: number | undefined) => count === undefined || (Number.isSafeInteger(count) && count >= 0);
  if (!validUnread(scores.unread) || scores.models.some(model => !validUnread(model.unread))
    || scores.picks.some(({ benchmark, horizons }) => horizons.some(target =>
    typeof target.matured !== "boolean" || !validFigure(target.assetReturn, 1)
    || (benchmark === null ? target.benchmarkReturn !== null || target.excessReturn !== null :
      !target.benchmarkReturn || !validFigure(target.benchmarkReturn, 1) || !target.excessReturn || !validFigure(target.excessReturn, 1))))
    || scores.assets.some(({ mentions, points }) => points.some(point => !validFigure(point, mentions)))) {
    throw new RunError("Published score outcomes are invalid");
  }
}

async function loadRound(paths: Paths, roundId: string, guard: Guard): Promise<PublishRound> {
  const committed = await loadCommittedRound(paths, roundId, guard);
  const proof = committed.proof;
  const matches = (id: RoundReadings["identity"]) => id?.roundId === roundId && id.sequence === proof.sequence
    && id.answersSha256 === proof.answersSha256 && id.marketSha256 === proof.marketSha256;
  const readingPath = join(paths.data, "readings", READER_VERSION, `${roundId}.json`);
  const scorePath = join(paths.data, "scores", `${roundId}.json`);
  let readings: RoundReadings | null = null;
  if (existsSync(readingPath)) {
    const stored = readJson<StoredReadings>(readingPath);
    if (stored?.version !== READER_VERSION || !matches(stored.identity) || !Array.isArray(stored.slots)) {
      throw new RunError("Published readings must match the committed round");
    }
    readings = await readRound(committed, replayReadings(stored.slots), readerModelOf(stored), new AbortController().signal);
    if (!Buffer.from(jsonBytes(readings)).equals(jsonBytes(stored))) {
      throw new RunError("Published reading differs from its committed round or pin");
    }
  }

  const hasScores = existsSync(scorePath);
  let scores: RoundScores | null = null;
  if (hasScores && readings) {
    try {
      const saved = readJson<RoundScores>(scorePath);
      if (saved?.schema === SCORE_SCHEMA && matches(saved.identity) && saved.readerVersion === readings.version
        && Buffer.from(jsonBytes(readerModelOf(saved))).equals(jsonBytes(readerModelOf(readings)))) {
        await checkScoreInputs(saved, readings, committed);
        scores = saved;
      }
    } catch { /* Invalid derived scores leave a dated gap without hiding the committed round. */ }
  }
  return { committed, readings, scores, scoresUnavailable: hasScores && !scores, coverage: readCoverage(paths.data, proof) };
}

interface PublishArtifact {
  file: string;
  body: unknown;
}

function replaceBadges(directory: string, { index, images }: ReturnType<typeof publishBadges>): void {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(directory, ".badges-"));
  const next = join(staging, BADGES_DIRECTORY);
  const current = join(directory, BADGES_DIRECTORY);
  const previous = join(staging, "previous");
  let canCleanUp = true;
  try {
    writeJson(join(staging, BADGE_INDEX_FILE), index);
    for (const { id, svg } of images) writeBytes(join(next, `${id}.svg`), new TextEncoder().encode(svg));
    if (existsSync(current)) renameSync(current, previous);
    try {
      renameSync(next, current);
    } catch (error) {
      if (existsSync(previous)) {
        canCleanUp = false;
        renameSync(previous, current);
        canCleanUp = true;
      }
      throw error;
    }
  } finally {
    if (canCleanUp) rmSync(staging, { recursive: true, force: true });
  }
}

/** Regenerate the static screen data. Reads local committed inputs and never calls providers. */
export async function publish(paths: Paths, guard: Guard, siteOrigin = process.env.STONKS_SITE_ORIGIN) {
  const rounds = await Promise.all(ledgerProofFiles(paths).map(path => loadRound(paths, basename(path, ".json"), guard)));
  rounds.sort((a, b) => a.committed.proof.sequence - b.committed.proof.sequence);
  for (const [index, round] of rounds.entries()) {
    const next = rounds[index + 1]?.committed.proof;
    const proof = round.committed.proof;
    if (next && (next.sequence <= proof.sequence || next.roundId <= proof.roundId)) {
      throw new RunError("Public round proofs must have distinct, increasing identities");
    }
  }

  const latest = rounds.at(-1);
  const prior = publishedComparison(latest, rounds.slice(0, -1));
  const home = publishHome(latest?.committed.proof ?? null, latest?.readings ?? null,
    rounds.slice(0, -1).flatMap(round => round.readings ?? []), latest?.coverage, prior);
  const feed = publishFeed(rounds, home);
  const origin = publicationOrigin(siteOrigin);
  const rss = new TextEncoder().encode(feedRss(feed, origin));
  const csv = publishCsv(rounds);
  if (latest && scanFields(guard, csv.privacyFields)) {
    throw new RunError("Published CSV needs a privacy check");
  }
  const assets = publishAssets(rounds);
  const visibility = publishVisibility(rounds);
  const badges = publishBadges(visibility.rounds);
  if (badges.images.length && scanFields(guard, badges.images.flatMap(({ id, name }) => [id, name]))) {
    throw new RunError("Published badges need a privacy check");
  }
  const movers = Object.values(visibility.attention.movers).flat();
  const tracking = visibility.attention.comparison?.tracking;
  const newPicks = visibility.attention.comparison?.models.flatMap(({ picks }) => picks ?? []) ?? [];
  const comparisonAssets = [...movers, ...(tracking?.entering ?? []), ...(tracking?.leaving ?? []), ...newPicks];
  if (comparisonAssets.length && scanFields(guard, comparisonAssets.flatMap(({ id, name, symbol }) => [id, name, symbol]))) {
    throw new RunError("Published attention movers need a privacy check");
  }
  const artifacts: PublishArtifact[] = [
    { file: "home.json", body: home },
    { file: "assets.json", body: assets },
  ];
  const readings = rounds.flatMap(round => round.readings ? [round.readings] : []);
  const scores = rounds.flatMap(round => round.scores ? [round.scores] : []);
  const readingPrior = latest?.readings ? prior : { previous: null };
  artifacts.push(
    { file: "minds.json", body: publishMinds(readings, readingPrior) },
    { file: "record.json", body: publishRecord(scores, rounds.map(({ committed, readings, scoresUnavailable }) => ({
      panel: committed.panel, questions: committed.questions, roundId: committed.proof.roundId,
      scoresUnavailable,
      askTimes: answerAskTimes(committed.slots),
      ...(readings && { unread: unreadByMember(readings.slots) }),
    })), assets.assets) },
    { file: "snapshot.json", body: publishSnapshot(readings, readingPrior) },
    { file: FEED_JSON, body: feed },
    { file: VISIBILITY_FILE, body: visibility },
  );
  const directory = join(paths.data, "site");
  const svg = dailyCard(home);
  const card = svg && home.round ? dailyCardFile(home.round.roundId) : null;
  // Install the dated card before replacing the JSON that references it.
  if (card && svg) writeBytes(join(directory, card), new TextEncoder().encode(svg));
  for (const { file, body } of artifacts) writeJson(join(directory, file), body);
  writeBytes(join(directory, FEED_RSS), rss);
  const encoder = new TextEncoder();
  writeBytes(join(directory, PICKS_CSV), encoder.encode(csv.picks));
  writeBytes(join(directory, COVERAGE_CSV), encoder.encode(csv.coverage));
  replaceBadges(directory, badges);
  const files = [...artifacts.map(artifact => artifact.file), FEED_RSS, PICKS_CSV, COVERAGE_CSV, ...(card ? [card] : []),
    BADGE_INDEX_FILE, ...badges.images.map(({ id }) => `${BADGES_DIRECTORY}/${id}.svg`)];
  writePublication(directory, rounds.map(round => round.committed.proof.roundId), files, origin);
  return { rounds: rounds.length, roundId: home.round?.roundId ?? null, readingReady: home.board !== null,
    files };
}
