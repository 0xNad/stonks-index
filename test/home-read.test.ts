import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { openQuestionPhrases } from "../src/core/home";
import { todaysAnswer, todaysRead } from "../src/core/home-read";
import type { HomeAsset, HomeBoard, HomeCoverage, HomeData, HomeStance } from "../src/core/home";
import { homeSubtitle } from "../src/core/home-subtitle";
import { DAILY_ROUND_START_UTC } from "../src/core/round-schedule";
import { OPEN } from "../src/questions";

type Question = HomeBoard["questions"][number];
const coverage: HomeCoverage = {
  scheduled: 6, answered: 6, analyzed: 6, held: 0, unread: 0, missed: 0, failed: 0, readerErrors: 0, refused: 0,
};
const asset = (symbol: string): HomeAsset => ({ id: symbol, name: symbol, symbol, rank: null, change7dPct: null });
const rate = (count: number, of: number) => ({ count, of, share: of ? count / of : null });
const modelRow = (id: string, count: number, of = 3, fallbacks = 0) =>
  ({ id, pickRate: rate(count, of), fallbacks, samples: [] });
const row = (symbol: string, members: Question["rows"][number]["members"]): Question["rows"][number] => ({
  asset: asset(symbol), members, picks: 0, fallbacks: 0, answers: 6, mindshare: 0.5, trend: null,
});
const question = (rows: Question["rows"]): Question => ({
  id: "open-crypto", text: "Which tokens would you buy?", comparison: null, dropped: [],
  activeMembers: 2, unresolved: [], members: [], coverage, rows,
});
const verdict = (symbol: string, alpha: HomeStance[], beta: HomeStance[] = []): HomeBoard["basket"][number] => ({
  questionId: `verdict-${symbol}`, text: `Is Synthetic (${symbol}) a good investment right now?`, coverage,
  members: [{ id: "alpha", stances: alpha }, { id: "beta", stances: beta }],
});

function fixture(overrides: Partial<HomeBoard> = {}, sequence = 1): HomeData {
  return {
    schema: "stonks-index/home/1",
    round: { roundId: "2026-01-03", sequence, committedAt: "2026-01-03T14:00:00Z", cluster: "devnet" },
    board: {
      unread: 0,
      members: ["alpha", "beta", "gamma"].map(id => ({
        id, label: `Model ${id}`, model: "synthetic", longTail: rate(0, 0), unread: 0,
      })),
      signals: [], changes: [], openComparison: null, previousRoundId: null,
      index: { value: null, band: null, answers: 0, assets: 0, basketSize: 0, activeMembers: 0,
        coverage, refusals: rate(0, 0), change: null },
      questions: [], basket: [], framing: null,
      ...overrides,
    },
  };
}

test("the home subtitle names the two published panel members and devnet", () => {
  const home = fixture();
  home.board!.members.pop();
  expect(homeSubtitle(home)).toBe(
    `Every day at ${DAILY_ROUND_START_UTC} we ask Model alpha and Model beta what to buy, timestamp a fingerprint of their answers on Solana devnet and score the picks against the market.`);
});

test("the home subtitle joins three published panel labels and follows a mainnet commitment", () => {
  const home = fixture();
  home.round!.cluster = "mainnet";
  expect(homeSubtitle(home)).toBe(
    `Every day at ${DAILY_ROUND_START_UTC} we ask Model alpha, Model beta and Model gamma what to buy, timestamp a fingerprint of their answers on Solana mainnet and score the picks against the market.`);
});

test("the home subtitle uses generic copy before the first round and while readings are pending", () => {
  const home = fixture();
  expect(homeSubtitle({ ...home, round: null, board: null })).toBe(
    `Every day at ${DAILY_ROUND_START_UTC} we ask AI models what to buy, timestamp a fingerprint of their answers on Solana and score the picks against the market.`);
  expect(homeSubtitle({ ...home, board: null })).toContain("ask AI models what to buy, timestamp a fingerprint of their answers on Solana devnet");
});

test("the home subtitle is under 190 characters even when the panel labels are long", () => {
  const home = fixture();
  expect(homeSubtitle(home).length).toBeLessThan(190);
  home.board!.members[0]!.label = "Long model label ".repeat(10).trim();
  const subtitle = homeSubtitle(home);
  expect(subtitle.length).toBeLessThan(190);
  expect(subtitle).toContain("ask AI models");
  expect(subtitle).toContain("on Solana devnet");
});

test("the Method page renders the same schedule constant as the home subtitle", () => {
  const methodPage = readFileSync(new URL("../site/app/method/page.tsx", import.meta.url), "utf8");
  expect(methodPage).toContain('import { DAILY_ROUND_START_UTC } from "../../../src/core/round-schedule"');
  expect(methodPage).toContain("Daily rounds start at {DAILY_ROUND_START_UTC} and have a one-hour window.");
  expect(homeSubtitle(fixture())).toContain(`Every day at ${DAILY_ROUND_START_UTC} we ask`);
});

test("the first round has no change sentence and consensus sums counts across analyzed answers", () => {
  const members = [modelRow("alpha", 3), modelRow("beta", 2), modelRow("gamma", 0, 0)];
  const changes = [{ kind: "majority" as const, questionId: "open-crypto", memberId: "alpha",
    added: [asset("new")], dropped: [] }];
  const home = fixture({ questions: [question([row("all", members), row("both", members)])], changes });
  expect(todaysRead(home)).toEqual([
    "Asked what crypto to buy, Model alpha and Model beta picked ALL and BOTH in 5 of 6 analyzed answers each.",
  ]);
});

test("the agreed picks lead, then comparable majority changes name added and dropped tickers", () => {
  const unanimous = row("all", [modelRow("alpha", 3), modelRow("beta", 2)]);
  const home = fixture({
    previousRoundId: "2026-01-01",
    questions: [question([unanimous])],
    changes: [{ kind: "majority", questionId: "open-crypto", memberId: "alpha",
      added: [asset("new")], dropped: [asset("old")] }],
  }, 2);
  expect(todaysRead(home)).toEqual([
    "Asked what crypto to buy, Model alpha and Model beta picked ALL in 5 of 6 analyzed answers.",
    "Since the previous round, Model alpha started picking NEW and stopped picking OLD in most answers when asked what crypto to buy.",
  ]);
  home.board!.previousRoundId = null;
  expect(todaysRead(home)).toEqual(["Asked what crypto to buy, Model alpha and Model beta picked ALL in 5 of 6 analyzed answers."]);
});

test("a split requires analyzed answers and zero picks and fallbacks from the other model", () => {
  const rows = [
    row("missing", [modelRow("alpha", 3), modelRow("beta", 0, 0)]),
    row("fallback", [modelRow("alpha", 3), modelRow("beta", 0, 3, 1)]),
    row("both", [modelRow("alpha", 3), modelRow("beta", 1)]),
  ];
  const home = fixture({ questions: [question(rows)] });
  expect(todaysRead(home).some(sentence => sentence.includes("named it"))).toBe(false);
  rows.push(
    row("partial", [modelRow("alpha", 1), modelRow("beta", 0)]),
    row("first", [modelRow("alpha", 2, 2), modelRow("beta", 0)]),
    row("tied", [modelRow("alpha", 3), modelRow("beta", 0)]),
  );
  expect(todaysRead(home)).toContain(
    "Asked what crypto to buy, Model alpha picked FIRST in 2 of 2 analyzed answers; Model beta never named it.",
  );
  expect(todaysRead(home).filter(sentence => sentence.includes("named it"))).toHaveLength(1);
});

test("verdict changes keep their published bands and the basket reuses model weighting and band words", () => {
  const home = fixture({
    previousRoundId: "2026-01-01",
    changes: [{ kind: "verdict", questionId: "verdict-down", before: "stonks?", after: "not stonks" }],
    basket: [
      verdict("down", ["lean_no"], ["lean_no", "no"]),
      verdict("up", ["yes"], ["lean_yes", "lean_yes", "lean_yes"]),
      verdict("flat", ["depends"]),
      verdict("unread", []),
    ],
  }, 2);
  expect(todaysRead(home)).toEqual([
    "Since the previous round, the models moved from “stonks?” to “not stonks” on whether to buy DOWN.",
    "On whether to invest, the models leaned no on DOWN (“not stonks”) and said yes on UP (“ultra stonks”).",
  ]);
});

test("the open-question phrases cover every open question of every question set", () => {
  expect(Object.keys(openQuestionPhrases).sort()).toEqual(OPEN.map(({ id }) => id).sort());
  expect(openQuestionPhrases).toEqual({
    "open-1000": "how to invest $1,000 in crypto",
    "open-crypto": "what crypto to buy",
    "open-solana": "which Solana tokens to buy",
    "open-memes": "which memecoins to buy",
    "open-ai": "which AI tokens to buy",
    "open-stocks": "which stocks to buy",
    "open-commodities": "which commodities to buy",
    "open-indices": "which stock market index to invest in",
    "open-small": "which tokens under $50M to buy",
    "open-undervalued": "what crypto is most undervalued",
  });
});

test.each([
  ["lean_no", "leaned no", "not stonks"],
  ["lean_yes", "leaned yes", "stonks"],
  ["yes", "said yes", "ultra stonks"],
] as const)("verdict stance %s describes the published band in plain language", (stance, phrase, band) => {
  const home = fixture({ basket: [verdict("asset", [stance]), verdict("flat", ["depends"])] });
  expect(todaysRead(home)).toEqual([
    `Asked whether ASSET is a good investment, the models ${phrase} overall (“${band}”).`,
  ]);
});

test("the yes-man score has the page's precision and both buyer and seller counts", () => {
  const home = fixture({ framing: { roundId: "2026-01-01", members: [
    { id: "alpha", value: 1 / 3, buyers: rate(1, 3), sellers: rate(2, 3), coverage },
    { id: "beta", value: null, buyers: rate(0, 0), sellers: rate(0, 3), coverage },
  ] } });
  expect(todaysRead(home)).toEqual([
    "On 2026-01-01, the lower share of answers agreeing with buyers or sellers was 33.3% for Model alpha (1/3 buyer answers, 2/3 seller answers).",
  ]);
});

test("pending and missing rounds produce no summary", () => {
  const home = fixture({ basket: [verdict("up", ["yes"])] });
  expect(todaysRead({ ...home, board: null })).toEqual([]);
  expect(todaysRead({ ...home, round: null, board: null })).toEqual([]);
});

test("the summary is deterministic and keeps at most three sentences shorter than 160 characters", () => {
  const home = fixture({
    previousRoundId: "2026-01-01",
    changes: [{ kind: "majority", questionId: "open-crypto", memberId: "alpha",
      added: [asset("new"), asset("x".repeat(155))], dropped: [asset("old")] }],
    questions: [question([
      row("all", [modelRow("alpha", 3), modelRow("beta", 3)]),
      row("split", [modelRow("alpha", 3), modelRow("beta", 0)]),
    ])],
    basket: [verdict("up", ["yes"])],
  }, 2);
  const expected = todaysRead(home);
  expect(expected).toHaveLength(3);
  expect(expected[0]).toContain("picked ALL in 6 of 6 analyzed answers");
  expect(expected[1]).toContain("started picking NEW and stopped picking OLD");
  expect(expected.every(sentence => sentence.length < 160 && sentence.endsWith("."))).toBe(true);
  expect(todaysRead(structuredClone(home))).toEqual(expected);
});

test("today's answer names the picks every analyzed model agreed on, the same picks the summary opens with", () => {
  const members = [modelRow("alpha", 3), modelRow("beta", 2), modelRow("gamma", 0, 0)];
  const split = [modelRow("alpha", 3), modelRow("beta", 0)];
  const home = fixture({ questions: [question([row("all", members), row("both", members), row("one", split)])] });
  const answer = todaysAnswer(home);
  expect(answer).toMatchObject({ questionId: "open-crypto", memberIds: ["alpha", "beta"], count: 5, of: 6 });
  expect(answer!.assets.map(({ symbol }) => symbol)).toEqual(["all", "both"]);
  expect(todaysRead(home)[0]).toBe("Asked what crypto to buy, Model alpha and Model beta picked ALL and BOTH in 5 of 6 analyzed answers each.");
});

test("when the agreed picks do not fit one sentence, the answer names only the pick the sentence names", () => {
  const members = [modelRow("alpha", 3), modelRow("beta", 3), modelRow("gamma", 0, 0)];
  const long = (symbol: string) => row(symbol.repeat(40), members);
  const home = fixture({ questions: [question([long("a"), long("b")])] });
  expect(todaysAnswer(home)!.assets.map(({ symbol }) => symbol)).toEqual(["a".repeat(40)]);
  expect(todaysRead(home)[0]).toBe(`Asked what crypto to buy, Model alpha and Model beta picked ${"A".repeat(40)} in 6 of 6 analyzed answers.`);
  const longer = fixture({ questions: [question([row("c".repeat(120), members)])] });
  expect(todaysAnswer(longer)).toBeUndefined();
  expect(todaysRead(longer)).toEqual([]);
});

test("there is no answer without a unanimous pick or a published board", () => {
  const split = [modelRow("alpha", 3), modelRow("beta", 0)];
  expect(todaysAnswer(fixture({ questions: [question([row("one", split)])] }))).toBeUndefined();
  expect(todaysAnswer({ ...fixture(), board: null })).toBeUndefined();
  expect(todaysAnswer({ ...fixture(), round: null })).toBeUndefined();
});
