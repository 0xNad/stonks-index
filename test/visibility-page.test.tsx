import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import VisibilityPage from "../site/app/visibility/page";
import { TokenResult } from "../site/app/visibility/token-result";
import { readVisibilityFilters, readVisibilityQuery, replaceVisibilityQuery } from "../site/lib/visibility-query";
import { readVisibilityPayload } from "../site/lib/visibility-data";
import { assetRead } from "../src/core/asset-read";
import { measureVisibility } from "../src/core/visibility";
import { publishBadges } from "../src/publish/badges";

test("visibility renders an honest empty state with no rounds", () => {
  const data = mkdtempSync(join(realpathSync(tmpdir()), "stonks-visibility-empty-"));
  const prior = process.env.STONKS_SITE_DATA_DIR;
  process.env.STONKS_SITE_DATA_DIR = data;
  try {
    const html = renderToStaticMarkup(<VisibilityPage />);
    expect(html).toContain("No committed rounds yet.");
    expect(html).not.toContain("Visibility over time");
    expect(html).not.toContain("Does AI recommend your token?");
  } finally {
    if (prior === undefined) delete process.env.STONKS_SITE_DATA_DIR;
    else process.env.STONKS_SITE_DATA_DIR = prior;
    rmSync(data, { force: true, recursive: true });
  }
});

test("visibility shows the search controls and compact results before token details are opened", () => {
  const html = renderToStaticMarkup(<VisibilityPage />);
  const page = html.split('aria-labelledby="find-token"')[1]?.split("</section>")[0];
  expect(page).toContain("Solana ecosystem");
  expect(page).toContain("CoinGecko Trending");
  expect(page).toContain('<option value="unranked">Unranked</option>');
  expect(page).toContain("Details for Bitcoin");
  expect(page).not.toContain("Open question counts by model");
  expect(page).not.toContain("/badges/bitcoin.svg");
});

test("visibility search and filters round-trip in a deep link", () => {
  let url = new URL("https://example.invalid/visibility/?view=all#find-token");
  const filters = { scope: "solana", rank: "501+", signal: "no-pick" } as const;
  replaceVisibilityQuery(url, { state: null, replaceState: (_state, _title, next) => { url = new URL(String(next)); } },
    "same & symbol", filters);
  expect(readVisibilityQuery(url.search)).toBe("same & symbol");
  expect(readVisibilityFilters(url.search)).toEqual(filters);
  expect(url.searchParams.get("view")).toBe("all");
  expect(url.hash).toBe("#find-token");
  expect(readVisibilityFilters("?scope=unknown&rank=501&signal=unknown")).toEqual({ scope: "all", rank: "all", signal: "all" });
});

function roundOneToken(id: string) {
  const round = readVisibilityPayload(join(import.meta.dir, "..", "data")).rounds.find(({ sequence }) => sequence === 1)!;
  const asset = round.assets.find(asset => asset.id === id)!;
  const absent = { id: "absent", label: "Absent model", openAnswers: 0 };
  const badge = publishBadges([round]).index.badges.find(badge => badge.id === id);
  return renderToStaticMarkup(<TokenResult
    asset={{ ...asset, models: [...asset.models, { memberId: absent.id, named: 0, picked: 0 }] }}
    models={[...round.models, absent]} questions={round.questions}
    round={1} openAnswers={round.openAnswers} hasAssetPage={false} badge={badge} badgeOrigin="" />);
}

test("Jupiter leads with open counts and shows its verdict counts separately", () => {
  const html = roundOneToken("jupiter-exchange-solana");
  expect(html).toContain("Open questions: named in <strong>3</strong> answers, picked in <strong>3</strong>.");
  expect(html).toContain("Named in 3 of 5 analyzed answers · Picked in 3");
  expect(html).toContain("Asked directly: named in <strong>4</strong> of 5 analyzed answers, picked in <strong>1</strong>.");
  expect(html.indexOf("Which Solana tokens are the best investment right now?")).toBeLessThan(html.indexOf("Asked directly"));
  expect(html).toContain("picked by 1 of 2 models");
  expect(html).toMatch(/Absent model<\/span><\/th><td colSpan="2">No analyzed open answers/);
});

test("a prompted-only token has a not named badge and visible verdict counts", () => {
  const html = roundOneToken("pump-fun");
  expect(html).toContain("Open questions: named in <strong>0</strong> answers, picked in <strong>0</strong>.");
  expect(html).toContain("Asked directly: named in <strong>2</strong> of 5 analyzed answers, picked in <strong>1</strong>.");
  expect(html).toContain("not named");
});

test("a verdict answer picking another asset counts as a direct answer only for the asked asset", () => {
  const rise = { id: "synthetic-rise", name: "Synthetic Rise", symbol: "rise" };
  const first = { id: "synthetic-first", name: "Synthetic First", symbol: "first" };
  const questionId = "verdict-synthetic-rise";
  const coverage = { analyzed: 1 };
  const model = { memberId: "alpha", coverage };
  const round = measureVisibility({
    roundId: "2026-01-03", sequence: 2, universe: { global: [], solana: [], trending: [rise, first] },
    extraRanks: new Map(), excludedIds: new Set(), panel: [{ id: "alpha", label: "Alpha" }],
    questions: [{ id: questionId, group: "verdict", text: "Is Synthetic Rise a good investment?" }],
    measures: { coverage, members: [{ ...model, sources: { links: 0, domains: [] } }], questions: [{
      questionId, coverage, members: [model],
      board: [{ assetId: first.id, members: [{ memberId: "alpha", pickRate: { count: 1 }, fallbacks: 0, majority: true }] }],
    }] },
  });
  const asked = round.assets.find(({ id }) => id === rise.id)!;
  const mentioned = round.assets.find(({ id }) => id === first.id)!;
  expect(asked.prompted).toEqual({ named: 0, picked: 0 });
  expect(asked.questions).toEqual([{ questionId, named: 0, picked: 0, models: [] }]);
  expect(mentioned.prompted).toBeUndefined();
  expect(mentioned.questions).toMatchObject([{ questionId, named: 1, picked: 1 }]);

  const render = (asset: typeof asked) => renderToStaticMarkup(<TokenResult asset={asset} questions={round.questions}
    models={round.models} round={round.sequence} openAnswers={round.openAnswers} hasAssetPage={false} badgeOrigin="" />);
  expect(render(asked)).toContain("Asked directly: named in <strong>0</strong> of 1 analyzed answer, picked in <strong>0</strong>.");
  const other = render(mentioned);
  expect(other).not.toContain("Asked directly");
  expect(other).toContain("Mentioned in other verdict answers (1)");
  expect(other).toContain("Named in 1 of 1 analyzed answer · Picked in 1");
  expect(assetRead({ ...rise, history: [] }, round, null)).toEqual([
    "When asked about Synthetic Rise directly, the models named it in 0 of 1 analyzed answer and picked it in 0.",
  ]);
  expect(assetRead({ ...first, history: [] }, round, null)).toEqual([]);
});
