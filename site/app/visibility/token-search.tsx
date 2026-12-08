"use client";

import { useEffect, useRef, useState } from "react";
import { allVisibility, browseVisibility, searchVisibility, visibilityRankBands, visibilityScopes, visibilitySignals } from "../../../src/core/visibility";
import type { VisibilityFilters, VisibilitySearchRow } from "../../../src/core/visibility";
import { tokenDetailPath } from "../../lib/static-details";
import type { TokenDetail } from "../../lib/static-details";
import { readVisibilityFilters, readVisibilityQuery, replaceVisibilityQuery } from "../../lib/visibility-query";
import { StaticDisclosure } from "../static-disclosure";
import { TokenResult } from "./token-result";
import type { TokenContext } from "./token-result";
import styles from "./visibility.module.css";

const pageSize = 12;

type Props = TokenContext & {
  index: VisibilitySearchRow[];
  roundId: string;
  hasTrending: boolean;
  priorAssets: { id: string; name: string; symbol: string }[];
  priorRound?: number;
};

export function TokenSearch({ index, roundId, hasTrending, priorAssets, priorRound, ...context }: Props) {
  const { openAnswers, round } = context;
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(allVisibility);
  const [directToken, setDirectToken] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const nextResult = useRef<HTMLElement>(null);

  useEffect(() => {
    function syncQuery() {
      const search = window.location.search;
      const value = readVisibilityQuery(search);
      const selected = readVisibilityFilters(search);
      if (!hasTrending && selected.scope === "trending") selected.scope = "all";
      if (!openAnswers) selected.signal = "all";
      setQuery(value);
      setFilters(selected);
      setDirectToken(value.trim().toLowerCase());
      setLimit(pageSize);
    }
    syncQuery();
    window.addEventListener("popstate", syncQuery);
    return () => window.removeEventListener("popstate", syncQuery);
  }, [hasTrending, openAnswers]);

  useEffect(() => {
    const result = nextResult.current;
    if (limit > pageSize && result) (result.querySelector("summary") ?? result).focus();
  }, [limit]);

  function update(value: string, selected: VisibilityFilters) {
    setQuery(value);
    setFilters(selected);
    setDirectToken("");
    setLimit(pageSize);
    replaceVisibilityQuery(window.location, window.history, value, selected);
  }

  const { counts, results } = browseVisibility(index, filters, query);
  // Earlier assets have no place in current-round filter totals, but still resolve saved search links.
  const previous = filters.scope === "all" && filters.rank === "all" && filters.signal === "all"
    ? searchVisibility(priorAssets, query) : [];
  const matches = results.length + previous.length;
  return <section className={`panel ${styles.panel}`} aria-labelledby="find-token">
    <h2 id="find-token" className={styles.searchHeading}><label htmlFor="token-search">Does AI recommend your token?</label></h2>
    <p id="token-search-help">Browse the tracked universe or search by token name, symbol or CoinGecko ID.</p>
    <input id="token-search" className={styles.input} type="search" autoComplete="off" placeholder="Jupiter, JUP or CoinGecko ID"
      aria-describedby="token-search-help" value={query} onChange={event => update(event.target.value, filters)} />
    <div className={styles.filters}>
      <label>CoinGecko list<select className={styles.input} value={filters.scope} onChange={event =>
        update(query, { ...filters, scope: event.target.value as VisibilityFilters["scope"] })}>
        <option value="all">{visibilityScopes.all}</option>
        <option value="solana">{visibilityScopes.solana}</option>
        {hasTrending && <option value="trending">{visibilityScopes.trending}</option>}
      </select></label>
      <label>Market-cap rank<select className={styles.input} value={filters.rank} onChange={event =>
        update(query, { ...filters, rank: event.target.value as VisibilityFilters["rank"] })}>
        <option value="all">All ranks</option>
        {visibilityRankBands.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Visibility<select className={styles.input} value={filters.signal} disabled={!openAnswers} onChange={event =>
        update(query, { ...filters, signal: event.target.value as VisibilityFilters["signal"] })}>
        <option value="all">All outcomes</option>
        {Object.entries(visibilitySignals).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
    </div>
    {filters.scope === "solana" && <p>CoinGecko’s Solana ecosystem list can include assets issued on other chains.</p>}
    {!hasTrending && <p>CoinGecko Trending membership is unavailable for this round.</p>}
    <p role="status">{matches ? `${matches} ${matches === 1 ? "match" : "matches"}` : "No tracked assets match."}
      {openAnswers > 0 && <> · {counts.picked} picked · {counts.fallback} fallback only · {counts["no-pick"]} no pick</>}
    </p>
    {openAnswers > 0 && <p className={styles.filterNote}>Counts cover this search and the selected list and rank.
      “Fallback only” means named as a fallback without a pick. “No pick” means never named in the analyzed open answers.</p>}
    {results.slice(0, limit).map(({ id, name, symbol, rank, signal }, position) =>
      <article key={id} data-token-id={id} ref={position === limit - pageSize ? nextResult : undefined} className={styles.result}>
        <header>
          <h3>{name} <span>{symbol.toUpperCase()}</span></h3>
          <p>{id} · {rank === null ? "Unranked" : `Rank #${rank}`}{openAnswers > 0 && ` · ${visibilitySignals[signal]}`}</p>
        </header>
        <StaticDisclosure<TokenDetail> title={`Details for ${name}`} url={`/${tokenDetailPath(roundId, id)}`} reveal={id === directToken}>
          {detail => <TokenResult {...context} {...detail} />}
        </StaticDisclosure>
      </article>)}
    {previous.slice(0, Math.max(0, limit - results.length)).map(({ id, name, symbol }, position) =>
      <article key={id} ref={results.length + position === limit - pageSize ? nextResult : undefined}
        tabIndex={-1} className={styles.result}>
        <h3>{name} <span>{symbol.toUpperCase()}</span></h3>
        <p>Leaving tracking · Tracked in round {priorRound}. Outside the tracked universe in round {round}.</p>
      </article>)}
    {matches > limit && <button className="chip" type="button" onClick={() => setLimit(limit + pageSize)}>Show more results</button>}
  </section>;
}
