import { boardAgreement, boardChangeLabels } from "../core/board-agreement";
import { RunError } from "../core/errors";
import { FEED_ATTRIBUTION, FEED_SCHEMA } from "../core/feed";
import type { FeedPayload, FeedRound } from "../core/feed";
import type { HomeData } from "../core/home";
import { todaysRead } from "../core/home-read";
import { datedCoverage } from "../core/onchain-coverage";
import type { PublishRound } from "./index";
import { publishedComparison } from "./visibility";
import { publishHome } from "./home";

function feedRound({ committed, readings, coverage }: PublishRound, { round, board }: HomeData): FeedRound {
  if (!round) throw new RunError("Feed round requires a proof");
  const questions = board?.questions.map(({ id, text, rows }) => ({
    id, text,
    picks: rows.flatMap(({ asset, members, mindshare, trend, matchedTrend, solanaLiquidity }) => {
      const agreement = boardAgreement(members);
      if (agreement.count === 0) return [];
      return [{ assetId: asset.id, ticker: asset.symbol.toUpperCase(), coinGeckoId: asset.id,
        solanaMint: datedCoverage(coverage, asset.id)?.mint.value ?? readings?.assets[asset.id]?.solanaMint ?? null,
        agreement, mindshare, change: trend ? boardChangeLabels[trend] : null,
        ...(matchedTrend && { matchedChange: matchedTrend }),
        ...(solanaLiquidity && { liquidityFlag: solanaLiquidity }),
      }];
    }),
  })) ?? committed.questions.filter(({ group }) => group === "open").map(({ id, text }) => ({ id, text, picks: [] }));
  return {
    ...round,
    proofLink: `/proof/#${committed.proof.roundId}`,
    panel: committed.panel.map(({ id, label, model }) => ({ id, label, model })),
    readingReady: board !== null,
    previousRoundId: board?.previousRoundId ?? null,
    ...(board?.comparison && { comparison: board.comparison }),
    index: { value: board?.index.value ?? null, band: board?.index.band ?? null },
    questions,
  };
}

/** Use the same board payload for each round that home uses for the latest one. */
export function publishFeed(rounds: readonly PublishRound[], home: HomeData): FeedPayload {
  const history: NonNullable<PublishRound["readings"]>[] = [];
  const entries = rounds.map((round, index) => {
    const { committed, readings, coverage } = round;
    const latest = committed.proof.roundId === home.round?.roundId;
    const board = latest ? home : publishHome(committed.proof, readings, history, coverage, publishedComparison(round, rounds.slice(0, index)));
    if (readings) history.push(readings);
    return { ...feedRound(round, board), ...(latest && { summary: todaysRead(home) }) };
  });
  return { schema: FEED_SCHEMA, attribution: FEED_ATTRIBUTION, rounds: entries.reverse() };
}
