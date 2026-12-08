export function answerAnchor(roundId: string, slotId: string): string {
  return `answer-${roundId}-${slotId}`;
}

export function answerPath(roundId: string, slotId: string, assetId?: string): string {
  const page = assetId === undefined ? "/proof/" : `/assets/${encodeURIComponent(assetId)}/`;
  return `${page}#${answerAnchor(roundId, slotId)}`;
}
