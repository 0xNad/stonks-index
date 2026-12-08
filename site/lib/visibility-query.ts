import { allVisibility, visibilityRankBands, visibilityScopes, visibilitySignals } from "../../src/core/visibility";
import type { VisibilityFilters } from "../../src/core/visibility";

export function readVisibilityQuery(search: string): string {
  return new URLSearchParams(search).get("q") ?? "";
}

export function readVisibilityFilters(search: string): VisibilityFilters {
  const params = new URLSearchParams(search);
  const scope = params.get("scope");
  const signal = params.get("signal");
  return {
    scope: (Object.keys(visibilityScopes) as VisibilityFilters["scope"][]).find(key => key === scope) ?? "all",
    rank: visibilityRankBands.find(({ id }) => id === params.get("rank"))?.id ?? "all",
    signal: (Object.keys(visibilitySignals) as VisibilityFilters["signal"][]).find(key => key === signal) ?? "all",
  };
}

export function replaceVisibilityQuery(location: Pick<Location, "href">, history: Pick<History, "replaceState" | "state">,
  query: string, filters?: VisibilityFilters): void {
  const url = new URL(location.href);
  if (query) url.searchParams.set("q", query);
  else url.searchParams.delete("q");
  if (filters) for (const key of ["scope", "rank", "signal"] as const) {
    if (filters[key] === allVisibility[key]) url.searchParams.delete(key);
    else url.searchParams.set(key, filters[key]);
  }
  if (url.href !== location.href) history.replaceState(history.state, "", url);
}
