import type { Attention } from "./attention";
import type { MarketUniverse, QuestionGroup } from "./types";
import { verdictAssetId } from "./verdict";

export const VISIBILITY_FILE = "visibility.json";
export const VISIBILITY_SCHEMA = "stonks-index/visibility/3";

const listKeys = ["global", "solana", "trending"] as const;
export type VisibilityList = typeof listKeys[number];
export const rankBuckets = [
  { id: "1-10", label: "1–10", min: 1, max: 10 },
  { id: "11-50", label: "11–50", min: 11, max: 50 },
  { id: "51-100", label: "51–100", min: 51, max: 100 },
  { id: "101-250", label: "101–250", min: 101, max: 250 },
  { id: "251-500", label: "251–500", min: 251, max: 500 },
] as const;

type Counts = { named: number; picked: number };
type ModelCounts = Counts & { memberId: string };
type ListedAsset = MarketUniverse["trending"][number];
type TrackedAsset = ListedAsset & { rank: number | null; lists: VisibilityList[] };

export type VisibilityAsset = TrackedAsset & Counts & {
  majority: boolean;
  models: ModelCounts[];
  prompted?: Counts;
  questions: (Counts & { questionId: string; models: (ModelCounts & { majority: boolean })[] })[];
};

export type VisibilityGroup = Counts & { tracked: number; namedShare: number | null; pickedShare: number | null };
export type VisibilitySources = {
  links: number;
  domains: { domain: string; count: number; share: number }[];
};

export type VisibilityRound = {
  roundId: string;
  sequence: number;
  readingReady: boolean;
  analyzedAnswers: number;
  openAnswers: number;
  models: { id: string; label: string; analyzedAnswers: number; openAnswers: number; sources: VisibilitySources }[];
  questions: { id: string; text: string; group: QuestionGroup; analyzedAnswers: number }[];
  summary: VisibilityGroup;
  buckets: (VisibilityGroup & { id: typeof rankBuckets[number]["id"] | "solana"; label: string })[];
  sources: VisibilitySources;
  assets: VisibilityAsset[];
};

export type VisibilityPayload = {
  schema: typeof VISIBILITY_SCHEMA;
  rounds: VisibilityRound[];
  attention: Attention;
};

type VisibilityMeasures = {
  coverage: { analyzed: number };
  members: readonly {
    memberId: string;
    coverage: { analyzed: number };
    sources: { links: number; domains: readonly { domain: string; count: number }[] };
  }[];
  questions: readonly {
    questionId: string;
    coverage: { analyzed: number };
    members: readonly { memberId: string; coverage: { analyzed: number } }[];
    board: readonly {
      assetId: string;
      members: readonly {
        memberId: string;
        pickRate: { count: number };
        fallbacks: number;
        majority: boolean;
      }[];
    }[];
  }[];
};

type VisibilityInput = Pick<VisibilityRound, "roundId" | "sequence"> & {
  universe: Pick<MarketUniverse, VisibilityList>;
  extraRanks: ReadonlyMap<string, number | null>;
  excludedIds: ReadonlySet<string>;
  panel: readonly { id: string; label: string }[];
  questions: readonly { id: string; text: string; group: QuestionGroup }[];
  measures: VisibilityMeasures | null;
};

export function trackedAssets({ universe, extraRanks, excludedIds }: Pick<VisibilityInput, "universe" | "extraRanks" | "excludedIds">): TrackedAsset[] {
  const assets = new Map<string, TrackedAsset>();
  for (const list of listKeys) {
    for (const entry of universe[list] ?? []) {
      const { id, name, symbol } = entry;
      if (excludedIds.has(id)) continue;
      const asset = assets.get(id) ?? { id, name, symbol, rank: null, lists: [] };
      if ("rank" in entry) asset.rank ??= entry.rank;
      if (!asset.lists.includes(list)) asset.lists.push(list);
      assets.set(id, asset);
    }
  }
  for (const asset of assets.values()) asset.rank ??= extraRanks.get(asset.id) ?? null;
  return [...assets.values()].sort((a, b) =>
    (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.id.localeCompare(b.id, "en"));
}

function group(assets: readonly VisibilityAsset[], openAnswers: number): VisibilityGroup {
  const tracked = assets.length;
  const named = assets.filter(asset => asset.named > 0).length;
  const picked = assets.filter(asset => asset.picked > 0).length;
  return { tracked, named, picked,
    namedShare: tracked && openAnswers ? named / tracked : null,
    pickedShare: tracked && openAnswers ? picked / tracked : null };
}

function topSources(sources: readonly VisibilityMeasures["members"][number]["sources"][], limit: number): VisibilitySources {
  const counts = new Map<string, number>();
  let links = 0;
  for (const source of sources) {
    links += source.links;
    for (const { domain, count } of source.domains) counts.set(domain, (counts.get(domain) ?? 0) + count);
  }
  const domains = [...counts].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, limit).map(([domain, count]) => ({ domain, count, share: count / links }));
  return { links, domains };
}

/** Total, bucket and model naming counts cover open questions. Verdict counts are separate. */
export function measureVisibility(input: VisibilityInput): VisibilityRound {
  const { roundId, sequence, panel, measures } = input;
  const analyzedAnswers = measures?.coverage.analyzed ?? 0;
  const memberMeasures = new Map(measures?.members.map(member => [member.memberId, member]));
  const models = panel.map(({ id, label }) => {
    const measured = memberMeasures.get(id);
    return { id, label, analyzedAnswers: measured?.coverage.analyzed ?? 0, openAnswers: 0,
      sources: topSources(measured ? [measured.sources] : [], 5) };
  });
  const modelsById = new Map(models.map(model => [model.id, model]));
  const assets: VisibilityAsset[] = trackedAssets(input).map(asset => ({
    ...asset, named: 0, picked: 0, majority: false, questions: [],
    models: panel.map(({ id }) => ({ memberId: id, named: 0, picked: 0 })),
  }));
  const byId = new Map(assets.map(asset => [asset.id, asset]));
  const questionInfo = new Map(input.questions.map(question => [question.id, question]));
  let openAnswers = 0;
  const questions = (measures?.questions ?? []).map(({ questionId, coverage, members: questionMembers, board }) => {
    const { text, group } = questionInfo.get(questionId)!;
    const askedId = group === "verdict" ? verdictAssetId(questionId) : undefined;
    const asked = askedId ? byId.get(askedId) : undefined;
    if (group === "open") {
      openAnswers += coverage.analyzed;
      for (const { memberId, coverage } of questionMembers) modelsById.get(memberId)!.openAnswers += coverage.analyzed;
    }
    for (const { assetId, members } of board) {
      const asset = byId.get(assetId);
      if (!asset) continue;
      const questionModels = members.flatMap(({ memberId, pickRate, fallbacks, majority }) => {
        const named = pickRate.count + fallbacks;
        return named ? [{ memberId, named, picked: pickRate.count, majority: group === "open" && majority }] : [];
      });
      if (!questionModels.length) continue;
      const counts = { named: 0, picked: 0 };
      for (const { memberId, named, picked, majority } of questionModels) {
        counts.named += named;
        counts.picked += picked;
        if (group === "open") {
          const model = asset.models.find(item => item.memberId === memberId)!;
          model.named += named;
          model.picked += picked;
          asset.majority ||= majority;
        }
      }
      if (group === "open") {
        asset.named += counts.named;
        asset.picked += counts.picked;
      } else if (asset === asked) {
        asked.prompted = counts;
      }
      asset.questions.push({ questionId, ...counts, models: questionModels });
    }
    if (asked && !asked.prompted) {
      asked.prompted = { named: 0, picked: 0 };
      asked.questions.push({ questionId, ...asked.prompted, models: [] });
    }
    return { id: questionId, text, group, analyzedAnswers: coverage.analyzed };
  });

  const buckets: VisibilityRound["buckets"] = rankBuckets.map(({ id, label, min, max }) => ({
    id, label, ...group(assets.filter(({ rank }) => rank !== null && rank >= min && rank <= max), openAnswers),
  }));
  buckets.push({ id: "solana", label: "Solana top 250",
    ...group(assets.filter(({ lists }) => lists.includes("solana")), openAnswers) });
  return { roundId, sequence, readingReady: measures !== null, analyzedAnswers, openAnswers, models, questions, assets, buckets,
    summary: group(assets, openAnswers), sources: topSources(measures?.members.map(member => member.sources) ?? [], 10) };
}

type TokenIdentity = Pick<TrackedAsset, "id" | "name" | "symbol">;

export function searchVisibility<T extends TokenIdentity>(assets: readonly T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const exact: T[] = [];
  const partial: T[] = [];
  for (const asset of assets) {
    const terms = [asset.id, asset.name, asset.symbol].map(term => term.toLowerCase());
    if (terms.includes(needle)) exact.push(asset);
    else if (terms.some(term => term.includes(needle))) partial.push(asset);
  }
  return [...exact, ...partial];
}

export const visibilityScopes = { all: "All tracked assets", solana: "Solana ecosystem", trending: "CoinGecko Trending" };
export const visibilitySignals = { picked: "Picked", fallback: "Fallback only", "no-pick": "No pick" };
const scopeFlags = { solana: 1, trending: 2 } as const;
const namedFlag = 4;
const pickedFlag = 8;
export const visibilityRankBands = [
  ...rankBuckets,
  { id: "501+", label: "501+", min: 501, max: Infinity },
  { id: "unranked", label: "Unranked", min: null, max: null },
] as const;

type VisibilitySignal = keyof typeof visibilitySignals;
export type VisibilityFilters = {
  scope: keyof typeof visibilityScopes;
  rank: "all" | typeof visibilityRankBands[number]["id"];
  signal: "all" | VisibilitySignal;
};
export const allVisibility: VisibilityFilters = { scope: "all", rank: "all", signal: "all" };

// Keep the initial route payload to identity, rank, and flags for list membership and open-answer outcome.
export type VisibilitySearchRow = [id: string, name: string, symbol: string, rank: number | null, flags: number];

export function visibilitySearchIndex(assets: readonly VisibilityAsset[]): VisibilitySearchRow[] {
  return assets.map(({ id, name, symbol, rank, lists, named, picked }) => [
    id, name, symbol, rank, (lists.includes("solana") ? scopeFlags.solana : 0)
      | (lists.includes("trending") ? scopeFlags.trending : 0) | (named > 0 ? namedFlag : 0) | (picked > 0 ? pickedFlag : 0),
  ]);
}

export function browseVisibility(index: readonly VisibilitySearchRow[], filters: VisibilityFilters, query = "") {
  const { scope, rank, signal } = filters;
  const band = visibilityRankBands.find(candidate => candidate.id === rank);
  const eligible = index.flatMap(([id, name, symbol, assetRank, flags]) => {
    if (scope !== "all" && !(flags & scopeFlags[scope])) return [];
    if (band && (band.min === null ? assetRank !== null : assetRank === null || assetRank < band.min || assetRank > band.max)) return [];
    const outcome: VisibilitySignal = flags & pickedFlag ? "picked" : flags & namedFlag ? "fallback" : "no-pick";
    return [{ id, name, symbol, rank: assetRank, signal: outcome }];
  });
  const matching = query.trim() ? searchVisibility(eligible, query) : eligible;
  const counts = { picked: 0, fallback: 0, "no-pick": 0 };
  for (const asset of matching) counts[asset.signal]++;
  return { counts, results: signal === "all" ? matching : matching.filter(asset => asset.signal === signal) };
}
