import { measureAttention } from "../core/attention";
import { measureVisibility, trackedAssets, VISIBILITY_SCHEMA } from "../core/visibility";
import type { VisibilityPayload } from "../core/visibility";
import { describeComparison, matchedAnalyzedQuestions } from "../readings/comparison";
import { trackingChanges } from "../core/round-comparison";
import type { PublishedComparison } from "../readings/comparison";
import { measureRound } from "../readings/measures";
import { trackingInputs } from "../readings/registry";
import type { PublishRound } from "./index";

function committedTracking(round: PublishRound["committed"]) {
  return trackedAssets(trackingInputs(round.market));
}

export function publishedComparison(current: PublishRound | undefined, history: readonly PublishRound[]): PublishedComparison {
  const previous = history.at(-1);
  if (!current || !previous) return { previous: null };
  return { previous: previous.committed.proof, panels: history.map(({ committed }) => committed.panel).reverse(),
    tracking: trackingChanges(
    committedTracking(previous.committed), committedTracking(current.committed)) };
}

/** Project only committed listings and validated reader measures, with no I/O. */
export function publishVisibility(rounds: readonly PublishRound[]): VisibilityPayload {
  const projections = [...rounds].sort((a, b) => b.committed.proof.sequence - a.committed.proof.sequence).map(({ committed, readings }) => {
    const { roundId, sequence } = committed.proof;
    const measures = readings ? measureRound(readings) : null;
    const visibility = measureVisibility({ roundId, sequence, ...trackingInputs(committed.market), panel: committed.panel,
      questions: committed.questions, measures });
    return { visibility, readings, measures, panel: committed.panel };
  });
  const [current, previous] = projections;
  const openIds = new Set(current?.visibility.questions.filter(({ group }) => group === "open").map(({ id }) => id));
  const matches = current?.readings && previous?.readings && current.measures && previous.measures
    ? matchedAnalyzedQuestions(current.readings, previous.readings, current.measures, previous.measures)
      .filter(({ questionId }) => openIds.has(questionId)) : [];
  const details = current && previous && describeComparison(current.readings, previous.readings, previous.visibility,
    matches, projections.slice(2).flatMap(({ readings }) => readings ?? []), current.measures, previous.measures,
    trackingChanges(previous.visibility.assets, current.visibility.assets), projections.slice(1).map(({ panel }) => panel));
  return { schema: VISIBILITY_SCHEMA, rounds: projections.map(({ visibility }) => visibility),
    attention: measureAttention(current?.visibility, previous?.visibility, matches, details) };
}
