import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AssetReadBand } from "../site/app/assets/asset-read-band";
import { readAssetPayload } from "../site/lib/asset-data";
import { PriceMove } from "../site/lib/price-move";
import { UsdAmount } from "../site/lib/usd-amount";
import { readVisibilityPayload } from "../site/lib/visibility-data";
import { ASSET_PAYLOAD_SCHEMA } from "../src/core/asset-page";
import type { AssetMarkState, AssetPageData } from "../src/core/asset-page";
import { assetRead, assetVerdictBand } from "../src/core/asset-read";
import { measureAttention } from "../src/core/attention";
import type { HomeCoverage, HomeData } from "../src/core/home";
import { VISIBILITY_SCHEMA } from "../src/core/visibility";
import type { VisibilityAsset, VisibilityRound } from "../src/core/visibility";

const jupiterId = "jupiter-exchange-solana";
const roundId = "2099-01-03";

function fixture() {
  const members = [{ id: "claude", label: "Claude" }, { id: "gpt", label: "GPT" }];
  const questions: VisibilityRound["questions"] = [
    { id: "open-solana", text: "Which Solana tokens are the best investment right now?", group: "open", analyzedAnswers: 5 },
    { id: `verdict-${jupiterId}`, text: "Is Jupiter (JUP) a good investment right now?", group: "verdict", analyzedAnswers: 6 },
  ];
  const coverage: HomeCoverage = {
    scheduled: 6, answered: 5, analyzed: 5, held: 1, unread: 0, missed: 0, failed: 0, readerErrors: 0, refused: 0,
  };
  const homeFixture: HomeData = {
    schema: "stonks-index/home/1",
    round: { roundId, sequence: 1, committedAt: `${roundId}T14:00:00Z`, cluster: "devnet" },
    board: {
      unread: 0, members: [], signals: [], changes: [], openComparison: null, previousRoundId: null,
      index: { value: null, band: null, answers: 0, assets: 0, basketSize: 1, activeMembers: 0,
        coverage, refusals: { count: 0, of: 0, share: null }, change: null },
      questions: [], framing: null,
      basket: [{
        questionId: `verdict-${jupiterId}`, text: "Is Jupiter (JUP) a good investment right now?", coverage,
        members: [{ id: "claude", stances: ["lean_no", "lean_no"] }, { id: "gpt", stances: ["lean_no", "depends", "lean_no"] }],
      }],
    },
  };
  const marks = (...states: AssetMarkState[]) => states.map((state, index) => ({ state, sample: index + 1 }));
  const jupiterFixture: AssetPageData = {
    id: jupiterId, name: "Jupiter", symbol: "jup", members,
    questions,
    market: { roundId, fetchedAt: `${roundId}T13:00:00Z`, rank: null, priceUsd: null, change7dPct: null,
      marketCapUsd: null, volumeUsd: null, solanaMint: null, homeChain: "solana", tokenizedStock: false },
    history: [{ roundId, sequence: 1, questions: [{ id: "open-solana", members: [
      { id: "claude", unread: 0, marks: marks("held", "not-named", "not-named") },
      { id: "gpt", unread: 0, marks: marks("pick", "pick", "pick") },
    ] }] }],
    quotes: [], sources: [], afterMentions: null, majorityPicks: [],
  };
  const doge = { ...jupiterFixture, id: "dogecoin", name: "Dogecoin", symbol: "doge", history: [] };
  const tracked = (asset: Pick<AssetPageData, "id" | "name" | "symbol">, named: number, picked: number): VisibilityAsset => ({
    id: asset.id, name: asset.name, symbol: asset.symbol, rank: null, lists: ["global"],
    named, picked, majority: picked > 0, models: [], questions: [],
  });
  const sources = { links: 0, domains: [] };
  const visibilityFixture: VisibilityRound = {
    roundId, sequence: 1, readingReady: true, analyzedAnswers: 11, openAnswers: 5,
    models: members.map((member, index) => ({ ...member, analyzedAnswers: 5 + index, openAnswers: 2 + index, sources })),
    questions, buckets: [], sources, summary: { tracked: 3, named: 2, picked: 1, namedShare: 2 / 3, pickedShare: 1 / 3 },
    assets: [
      { ...tracked(jupiterFixture, 3, 3), prompted: { named: 4, picked: 4 }, questions: [
        { questionId: `verdict-${jupiterId}`, named: 4, picked: 4, models: [
          { memberId: "gpt", named: 2, picked: 2, majority: false }, { memberId: "claude", named: 2, picked: 2, majority: false },
        ] },
        { questionId: "open-solana", named: 3, picked: 3, models: [{ memberId: "gpt", named: 3, picked: 3, majority: true }] },
      ] },
      tracked(doge, 3, 0),
      tracked({ id: "synthetic-unnamed", name: "Synthetic unnamed", symbol: "syn" }, 0, 0),
    ],
  };
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "stonks-asset-read-"));
  try {
    const site = join(directory, "site");
    mkdirSync(site);
    writeFileSync(join(site, "home.json"), JSON.stringify(homeFixture));
    writeFileSync(join(site, "assets.json"), JSON.stringify({ schema: ASSET_PAYLOAD_SCHEMA, assets: [jupiterFixture, doge] }));
    writeFileSync(join(site, "visibility.json"), JSON.stringify({
      schema: VISIBILITY_SCHEMA, rounds: [visibilityFixture], attention: measureAttention(),
    }));
    const home = JSON.parse(readFileSync(join(site, "home.json"), "utf8")) as HomeData;
    const { assets } = readAssetPayload(directory);
    const [visibility] = readVisibilityPayload(directory).rounds;
    return { home, assets, visibility: visibility!, jupiter: assets.find(({ id }) => id === jupiterId)! };
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}

test("the model-weighted verdict leads, then the best question and the visibility totals", () => {
  const { jupiter, visibility, home } = fixture();
  const band = assetVerdictBand(jupiter.id, home, visibility.roundId);
  expect(band).toBe("not stonks");
  expect(assetRead(jupiter, visibility, band)).toEqual([
    "Asked whether JUP is a good investment, the models leaned no (“not stonks”).",
    "Asked which Solana tokens to buy, Claude picked it in 0 of 2 analyzed answers (1 held for a privacy check) and GPT picked it in 3 of 3 analyzed answers.",
    "In open questions, the models named Jupiter in 3 answers and picked it in 3.",
    "When asked about Jupiter directly, the models named it in 4 of 6 analyzed answers and picked it in 4.",
  ]);
});

test("an asset named without a pick has a lead and no pick question", () => {
  const { assets, visibility, home } = fixture();
  const doge = assets.find(({ id }) => id === "dogecoin")!;
  const band = assetVerdictBand(doge.id, home, visibility.roundId);
  expect(band).toBeNull();
  expect(assetRead(doge, visibility, band)).toEqual([
    "In open questions, the models named Dogecoin in 3 answers and picked it in 0.",
  ]);
});

test("only a published zero supports a never-named finding", () => {
  const { visibility, jupiter } = fixture();
  const { id, name, symbol } = visibility.assets.find(({ named }) => named === 0)!;
  expect(assetRead({ ...jupiter, id, name, symbol }, visibility, null)).toEqual([
    `No model named ${name} in this round's analyzed open answers.`,
  ]);
  expect(assetRead({ ...jupiter, id: "untracked" }, visibility, null)).toEqual([]);
  expect(assetRead(jupiter, { ...visibility, readingReady: false }, null)).toEqual([]);
});

test("question coverage distinguishes missing, held and analyzed answers without borrowing from another round", () => {
  const { jupiter, visibility, home } = fixture();
  const marks = jupiter.history[0]!.questions.find(({ id }) => id === "open-solana")!
    .members.find(({ id }) => id === "claude")!.marks;
  marks[1]!.state = "no-answer";
  marks[2]!.state = "reading-unavailable";
  expect(assetRead(jupiter, visibility, null)[0]).toBe(
    "Asked which Solana tokens to buy, Claude had no analyzed answers (1 held for a privacy check, 1 with no answer and 1 with no validated reading) and GPT picked it in 3 of 3 analyzed answers.");
  const anotherRound = { ...visibility, roundId: "2099-01-01" };
  expect(assetRead(jupiter, anotherRound, null)).toHaveLength(2);
  expect(assetVerdictBand(jupiter.id, home, anotherRound.roundId)).toBeNull();
});

test("the asset finding renders the label, lead, body and optional verdict art", () => {
  const { jupiter, visibility, home } = fixture();
  const band = assetVerdictBand(jupiter.id, home, visibility.roundId);
  const sentences = assetRead(jupiter, visibility, band);
  const html = renderToStaticMarkup(<AssetReadBand sentences={sentences} band={band} />);
  expect(html).toContain('id="asset-read" class="label">What the models said</h2>');
  expect(html).toContain(`>${sentences[0]}</p>`);
  // The sentence behind the lead keeps its own paragraph; the rest follow in a smaller one.
  expect(html).toContain(`<p>${sentences[1]}</p><p>${sentences.slice(2).join(" ")}</p>`);
  expect(html).toContain('class="verdict-stamp" data-mood="not"');
  expect(html).toContain('width:var(--character-asset-read);height:var(--character-asset-read)');
  const withNoVerdict = renderToStaticMarkup(<AssetReadBand sentences={assetRead(jupiter, visibility, null)} band={null} />);
  expect(withNoVerdict).toContain("What the models said");
  expect(withNoVerdict).not.toContain("verdict-stamp");
  expect(withNoVerdict).not.toContain("data-mood");
});

test.each([
  [134_500.125, "$134.5K", "$134,500.125"],
  [726_921_157, "$726.9M", "$726,921,157.00"],
  [1_234_000_000, "$1.2B", "$1,234,000,000.00"],
] as const)("large USD amount %s displays compact currency with the exact title and accessible text", (value, label, exact) => {
  const html = renderToStaticMarkup(<UsdAmount value={value} />);
  expect(html).toContain(`title="${exact}"`);
  expect(html).toContain(`aria-hidden="true">${label}</span>`);
  expect(html).toContain(`class="visually-hidden">${exact}</span>`);
});

test("the shared Prior 7-day move renders the arrow, direction and signed number", () => {
  const down = renderToStaticMarkup(<PriceMove value={-5.9132} />);
  expect(down).toContain('data-direction="down"');
  expect(down).toContain("lucide-arrow-down");
  expect(down).toContain("−5.9%");
  const up = renderToStaticMarkup(<PriceMove value={2.25} />);
  expect(up).toContain('data-direction="up"');
  expect(up).toContain("lucide-arrow-up");
  expect(up).toContain("+2.3%");
  const flat = renderToStaticMarkup(<PriceMove value={0} />);
  expect(flat).toContain("0.0%");
  expect(flat).not.toContain("data-direction");
  expect(renderToStaticMarkup(<PriceMove value={null} />)).toBe("Unavailable");
});
