import { expect, test } from "bun:test";
import { memberName } from "../src/core/home";
import type { HomeAsset, HomeBoard, HomeCoverage } from "../src/core/home";
import { panelPresence, questionLeaders } from "../src/core/home-leaders";

type Question = HomeBoard["questions"][number];
type Row = Question["rows"][number];

const coverage = (analyzed: number, answered = analyzed, scheduled = answered): HomeCoverage => ({
  scheduled, answered, analyzed, held: answered - analyzed, unread: 0, missed: scheduled - answered,
  failed: scheduled - answered, readerErrors: 0, refused: 0,
});
const asset = (symbol: string): HomeAsset => ({ id: symbol, name: `Synthetic ${symbol}`, symbol, rank: null, change7dPct: null });
const rate = (count: number, of: number) => ({ count, of, share: of ? count / of : null });
const row = (symbol: string, picks: number, counts: [string, number][], trend: Row["trend"] = null): Row => ({
  asset: asset(symbol), picks, fallbacks: 0, answers: 6, mindshare: null, trend,
  members: counts.map(([id, count]) => ({ id, pickRate: rate(count, 3), fallbacks: 0, samples: [] })),
});
type Answers = number | { analyzed: number; answered: number; scheduled: number };
const memberCoverage = (answers: Answers) => typeof answers === "number" ? coverage(answers)
  : coverage(answers.analyzed, answers.answered, answers.scheduled);
const question = (id: string, rows: Row[], answers: Record<string, Answers>,
  unresolved: Question["unresolved"] = []): Question => ({
  id, text: `Synthetic question ${id}?`, comparison: null, dropped: [], activeMembers: 2, unresolved, rows,
  coverage: coverage(Object.values(answers).reduce<number>((sum, count) => sum + memberCoverage(count).analyzed, 0)),
  members: Object.entries(answers).map(([member, count]) => ({ id: member, coverage: memberCoverage(count) })),
});
const member = (id: string, label: string) => ({ id, label, model: "synthetic", longTail: rate(0, 0), unread: 0 });

function board(questions: Question[], members = [member("alpha", "Model alpha"), member("beta", "Model beta"),
  member("gamma", "Model gamma")]): HomeBoard {
  return {
    unread: 0, members, signals: [], changes: [], openComparison: null, previousRoundId: null,
    index: { value: null, band: null, answers: 0, assets: 0, basketSize: 0, activeMembers: 0,
      coverage: coverage(0), refusals: rate(0, 0), change: null },
    questions, basket: [], framing: null,
  };
}

test("lab members get their short name and any other member keeps its published label", () => {
  expect(memberName({ id: "grok", label: "Grok 4.7 Build, via the Grok command-line tool" })).toBe("Grok");
  expect(memberName({ id: "claude", label: "Claude, via Claude Code" })).toBe("Claude");
  expect(memberName({ id: "gpt", label: "GPT, via Codex" })).toBe("GPT");
  expect(memberName({ id: "synthetic-grok", label: "Grok" })).toBe("Grok");
  expect(memberName({ id: "toString", label: "Model toString" })).toBe("Model toString");
});

test("each question keeps its first picked rows in board order and counts the rest", () => {
  const crypto = question("open-crypto", [
    row("BTC", 6, [["alpha", 3], ["beta", 3]], "rising"),
    row("ETH", 5, [["alpha", 3], ["beta", 2]]),
    row("SOL", 2, [["alpha", 2], ["beta", 0]], "first"),
    row("DOGE", 1, [["alpha", 1], ["beta", 0]]),
    row("PEPE", 0, [["alpha", 0], ["beta", 0]]),
  ], { alpha: 3, beta: 3 });
  const [leaders] = questionLeaders(board([crypto]));
  expect(leaders).toMatchObject({ id: "open-crypto", label: "Crypto", text: "Synthetic question open-crypto?",
    analyzed: 6, more: 1, unresolved: [] });
  expect(leaders!.leaders.map(({ asset, picks, of, models, trend }) =>
    [asset.symbol, picks, of, models.count, models.of, trend])).toEqual([
    ["BTC", 6, 6, 2, 2, "rising"],
    ["ETH", 5, 6, 2, 2, null],
    ["SOL", 2, 6, 1, 2, "first"],
  ]);
});

test("a question with no priced picks shows the names its answers gave, never as scored rows", () => {
  const stocks = question("open-stocks", [], { alpha: 3, beta: 3 }, [
    { name: "Alphabet", answers: 2 }, { name: "Amazon", answers: 2 }, { name: "Amphenol", answers: 2 },
    { name: "Apple", answers: 1 },
  ]);
  const memes = question("open-memes", [], { alpha: 3, beta: 3 });
  const [stockLeaders, memeLeaders] = questionLeaders(board([stocks, memes]));
  expect(stockLeaders).toMatchObject({ leaders: [], more: 0, analyzed: 6 });
  expect(stockLeaders!.unresolved.map(({ name }) => name)).toEqual(["Alphabet", "Amazon", "Amphenol"]);
  expect(memeLeaders).toMatchObject({ leaders: [], more: 0, unresolved: [], analyzed: 6 });
});

test("unresolved names stay off a question once any of its picks resolved", () => {
  const solana = question("open-solana", [row("JUP", 3, [["alpha", 3], ["beta", 0]])], { alpha: 3, beta: 3 },
    [{ name: "Unlisted token", answers: 2 }]);
  expect(questionLeaders(board([solana]))[0]!.unresolved).toEqual([]);
});

test("panel presence keeps a missed round apart from answers that could not be analyzed", () => {
  const members = [member("claude", "Claude, via Claude Code"), member("gpt", "GPT, via Codex"),
    member("grok", "Grok 4.7 Build, via the Grok command-line tool"), member("gemini", "Gemini, via its app")];
  const missed = { analyzed: 0, answered: 0, scheduled: 3 };
  const held = { analyzed: 0, answered: 3, scheduled: 3 };
  const questions = [
    question("open-crypto", [], { claude: 3, gpt: missed, grok: missed, gemini: held }),
    question("open-solana", [], { claude: 3, gpt: missed, grok: 2, gemini: held }),
  ];
  expect(panelPresence(board(questions, members))).toEqual({
    answering: ["Claude", "Grok"], missed: ["GPT"], unanalyzed: ["Gemini"],
  });
  expect(panelPresence(board([], members))).toEqual({
    answering: [], missed: ["Claude", "GPT", "Grok", "Gemini"], unanalyzed: [],
  });
});
