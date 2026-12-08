import { expect, mock, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AssetQuotes } from "../site/app/assets/asset-answers";
import { ProofSlots } from "../site/app/proof/proof-slots";
import type { ProofSlot } from "../site/app/proof/proof-slots";
import { AgreementBars, BoardQuestionView } from "../site/lib/board-question";
import { boardTopPicks } from "../site/lib/board-top-picks";
import { prepareProofs } from "../site/scripts/prepare-proofs";
import { prepareHome } from "../site/lib/home-export";
import { QuestionLeaderBoxes } from "../site/lib/question-leaders";
import { answerTextPath } from "../site/lib/static-details";
import { answerDisplay } from "../src/core/answer-display";
import type { AssetPayload } from "../src/core/asset-page";
import type { FeedPayload } from "../src/core/feed";
import type { HomeData } from "../src/core/home";
import type { Proof } from "../src/core/types";
import { publish } from "../src/publish";
import { publishHome } from "../src/publish/home";
import { publishMinds } from "../src/publish/minds";
import { publishRecord } from "../src/publish/record";
import { answerAskTimes, loadCommittedRound, READER_VERSION } from "../src/reader";
import type { CommittedRound } from "../src/reader";
import { readRound, replayReadings } from "../src/readings";
import type { RoundReadings } from "../src/readings";
import type { RoundScores } from "../src/scores";
import { paths, readJson, writeJson } from "../src/storage";
import { firstRound, latestRound, modelFileSha256, writeHomeRound } from "./fixtures/home-rounds";

mock.module("server-only", () => ({}));
mock.module("../site/.generated/proofs.json", () => ({ default: [] }));
const { default: MindsPage } = await import("../site/app/minds/page");
const { default: RecordPage } = await import("../site/app/record/page");

const data = join(import.meta.dir, "../data");
const siteData = join(data, "site");
const roundId = "2026-12-03";
const proof = readJson<Proof>(join(data, "proofs", `${roundId}.json`));
const readings = readJson<RoundReadings>(join(data, "readings", READER_VERSION, `${roundId}.json`));
const board = publishHome(proof, readings).board!;
const committed = readJson<Pick<CommittedRound, "slots" | "questions" | "panel">>(join(data, "rounds", `${roundId}.answers.json`));
const assets = readJson<AssetPayload>(join(siteData, "assets.json")).assets;
const lines = (file: string) => readFileSync(join(siteData, file), "utf8").split(/\r?\n/).filter(row => row.startsWith(`${roundId},`));

test("the qs-2 board renders each open question and exports unpriced names without picks", async () => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "stonks-qs2-evidence-"));
  try {
    const output = paths(join(dir, "state"), join(dir, "data"));
    const date = "2026-12-09";
    await writeHomeRound(output, date, 7);
    await publish(output, () => null);
    const directory = join(output.data, "site");
    const { board } = readJson<HomeData>(join(directory, "home.json"));
    const html = renderToStaticMarkup(<QuestionLeaderBoxes board={board!} />);
    expect(html.match(/<h3\b/g)).toHaveLength(10);
    for (const label of ["Commodities", "Indices", "Small caps", "Undervalued"]) expect(html).toContain(`>${label}</h3>`);

    const { questions } = readJson<FeedPayload>(join(directory, "feed.json")).rounds[0]!;
    const coverage = readFileSync(join(directory, "coverage.csv"), "utf8");
    const picks = readFileSync(join(directory, "picks.csv"), "utf8");
    for (const [id, name] of [["open-commodities", "Gold"], ["open-indices", "S&P 500"]] as const) {
      expect(board!.questions.find(question => question.id === id)).toMatchObject({ rows: [], unresolved: [{ name, answers: 1 }] });
      expect(questions.find(question => question.id === id)?.picks).toEqual([]);
      expect(coverage).toContain(`${date},${id},synth`);
      expect(picks).not.toContain(`,${id},`);
    }
    expect(html).toContain(">Gold</strong>");
    expect(html).toContain(">S&amp;P 500</strong>");
    expect(html).toContain("No CoinGecko price for these names, so they are never scored.");
    for (const id of ["open-small", "open-undervalued"]) {
      expect(questions.find(question => question.id === id)?.picks).toHaveLength(1);
      expect(coverage).toContain(`${date},${id},synth`);
      expect(picks).toContain(`,${id},open,`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function withProofSlots(check: (slots: ProofSlot[]) => void) {
  const site = mkdtempSync(join(realpathSync(tmpdir()), "stonks-evidence-"));
  try {
    prepareProofs(data, site);
    const proofSlots = readJson<Record<string, ProofSlot[]>>(join(site, ".generated", "proof-slots.json"));
    check(proofSlots[roundId]!);
  } finally {
    rmSync(site, { recursive: true, force: true });
  }
}

function renderRoundPage(file: string, payload: unknown, page: React.ReactElement) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "stonks-evidence-page-"));
  const previous = process.env.STONKS_SITE_DATA_DIR;
  try {
    writeJson(join(dir, "site", file), payload);
    process.env.STONKS_SITE_DATA_DIR = dir;
    return renderToStaticMarkup(page);
  } finally {
    if (previous === undefined) delete process.env.STONKS_SITE_DATA_DIR;
    else process.env.STONKS_SITE_DATA_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the 2026-12-03 Board and picks CSV resolve to the same committed answer and every linked slot exists", () =>
  withProofSlots(proofSlots => {
    const proofMarkup = renderToStaticMarkup(<ProofSlots roundId={roundId} slots={proofSlots} />);
    const pages = new Map(assets.map(asset => [`/assets/${asset.id}/`, renderToStaticMarkup(<AssetQuotes
      quotes={asset.quotes} members={asset.members} questions={asset.questions} />)]));
    pages.set("/proof/", proofMarkup);
    const boardMarkup = board.questions.map(question => renderToStaticMarkup(<BoardQuestionView
      data={question} models={board.members} roundId={roundId} />)).join("");
    const boardPaths = [...boardMarkup.matchAll(/href="([^"]+#answer-[^"]+)"/g)].map(([, path]) => path!);
    const samples = board.questions.flatMap(question => question.rows.flatMap(row => row.members.flatMap(member => member.samples)));
    expect(boardPaths).toHaveLength(samples.length);
    expect(boardMarkup.match(new RegExp(`href="/proof/?#${roundId}"`, "g"))).toHaveLength(samples.length);
    const csvPaths = lines("picks.csv").map(row => row.slice(row.lastIndexOf(",") + 1));
    for (const path of new Set([...boardPaths, ...csvPaths])) {
      const [page, anchor] = path.split("#");
      expect(pages.get(page!)?.split(`id="${anchor}"`)).toHaveLength(2);
    }

    const slotId = "claude/open-1000/1";
    const path = `/assets/bitcoin/#answer-${roundId}-${slotId}`;
    expect(boardPaths).toContain(path);
    expect(csvPaths).toContain(path);
    const slot = committed.slots.find(item => item.id === slotId)!;
    const quote = assets.find(asset => asset.id === "bitcoin")?.quotes.find(item => item.roundId === roundId && item.slotId === slotId);
    expect(slot.terminal).toBe("answer");
    if (slot.terminal !== "answer") throw new Error("Expected a committed answer");
    expect(quote?.answer).toBe(slot.answer.text);
    const escaped = renderToStaticMarkup(<>{answerDisplay(slot.answer.text)}</>);
    expect(pages.get("/assets/bitcoin/")).toMatch(new RegExp(`id="answer-${roundId}-${slotId}"[^>]*><summary>Full answer</summary>`));
    expect(pages.get("/assets/bitcoin/")).not.toContain(escaped);
    expect(pages.get("/assets/bitcoin/")).toMatch(new RegExp(`href="/proof/?#${roundId}"`));
    for (const proofSlot of proofSlots) {
      const source = committed.slots.find(({ id }) => id === proofSlot.id)!;
      expect(proofSlot.answer?.text).toBe(source.terminal === "answer" ? source.answer.text : undefined);
    }
  }));

test("the on-demand answer files match committed answers and never rewrite the proof bytes", () => {
  const site = mkdtempSync(join(realpathSync(tmpdir()), "stonks-answer-export-"));
  try {
    prepareProofs(data, site);
    prepareHome(data, site);
    const dir = join(site, "public");
    const answersFile = join("rounds", `${roundId}.answers.json`);
    expect(readFileSync(join(dir, "proof-files", answersFile))).toEqual(readFileSync(join(data, answersFile)));
    // Quotes span every committed round, and slot ids repeat across rounds, so compare each quote
    // with the answer committed in its own round.
    const answerTexts = new Map<string, Map<string, string>>();
    const answersIn = (id: string) => {
      let texts = answerTexts.get(id);
      if (!texts) {
        const round = readJson<Pick<CommittedRound, "slots">>(join(data, "rounds", `${id}.answers.json`));
        texts = new Map(round.slots.flatMap(slot => slot.terminal === "answer" ? [[slot.id, slot.answer.text]] : []));
        answerTexts.set(id, texts);
      }
      return texts;
    };
    for (const asset of assets) for (const quote of asset.quotes) {
      expect(readJson(join(dir, answerTextPath(quote.roundId, quote.slotId)))).toEqual({ answer: answersIn(quote.roundId).get(quote.slotId) });
    }
  } finally {
    rmSync(site, { recursive: true, force: true });
  }
});

test("Proof preserves GPT's requested model when the 2026-12-03 answer did not report one", () =>
  withProofSlots(proofSlots => {
    const slot = committed.slots.find(item => item.id === "gpt/open-1000/1")!;
    if (slot.terminal !== "answer") throw new Error("Expected a committed GPT answer");
    expect(slot.answer.reportedModel).toBeNull();
    const evidence = proofSlots.find(item => item.id === slot.id)!;
    const markup = renderToStaticMarkup(<ProofSlots roundId={roundId} slots={[evidence]} />);
    expect(markup).toContain(`${slot.answer.model} (requested, not reported) · AI-generated`);
  }));

test("Minds shows the same non-house answered and analyzed totals as coverage CSV", () => {
  const openIds = new Set(committed.questions.filter(({ group }) => group !== "house").map(({ id }) => id));
  const counts = { scheduled: 0, answered: 0, analyzed: 0, unread: 0 };
  for (const row of lines("coverage.csv")) {
    const [, question, , , scheduled, answered, analyzed, , unread] = row.split(",");
    if (!openIds.has(question!)) continue;
    counts.scheduled += Number(scheduled);
    counts.answered += Number(answered);
    counts.analyzed += Number(analyzed);
    counts.unread += Number(unread);
  }
  expect(counts).toMatchObject({ answered: 85, analyzed: 84, unread: 1 });
  const html = renderRoundPage("minds.json", publishMinds([readings]), <MindsPage />);
  expect(html).toContain(`${counts.answered} of ${counts.scheduled} non-house calls answered · ${counts.analyzed} analyzed · ${counts.unread} unread`);
});

test("Record puts contributing ask times under Asked at and the snapshot under Prices at", () => {
  const scores = readJson<RoundScores>(join(data, "scores", `${roundId}.json`));
  const record = publishRecord([scores], [{ ...committed, roundId, askTimes: answerAskTimes(committed.slots) }], assets);
  const html = renderRoundPage("record.json", record, <RecordPage />);
  expect(html).toContain('<th scope="col">Asked at</th><th scope="col">Prices at</th>');
  const row = [...html.matchAll(/<tr>(.*?)<\/tr>/gs)].find(([, cells]) => /href="\/assets\/bitcoin\/?"/.test(cells!)
    && cells!.includes(roundId) && cells!.includes("claude-opus-5-5") && cells!.includes("$1,000"))?.[1];
  const cells = [...row!.matchAll(/<td>(.*?)<\/td>/gs)].map(([, cell]) => cell);
  const asks = committed.slots.flatMap(slot => slot.member === "claude" && slot.question === "open-1000"
    && slot.terminal === "answer" ? slot.attempts!.filter(attempt => attempt.status === "answer").map(attempt => attempt.startedAt!) : []).sort();
  expect(asks).toHaveLength(3);
  expect([...cells[2]!.matchAll(/dateTime="([^"]+)"/g)].map(([, at]) => at)).toEqual(asks);
  const score = scores.picks.find(pick => pick.assetId === "bitcoin" && pick.memberId === "claude" && pick.questionId === "open-1000")!;
  expect(cells[3]).toContain(`dateTime="${score.start.snapshotAt}"`);
});

test("the 2026-12-03 agreement gives each model's pick count, including GPT's minority pick", () => {
  const top = boardTopPicks(board);
  const bitcoin = top.find(({ row }) => row.asset.id === "bitcoin")!;
  const ethereum = top.find(({ row }) => row.asset.id === "ethereum")!;
  const markup = renderToStaticMarkup(<AgreementBars members={bitcoin.row.members} models={board.members} />);
  expect(markup).toContain("Claude picked it in 3 of 3 analyzed answers. GPT picked it in 3 of 3 analyzed answers.");
  const split = renderToStaticMarkup(<AgreementBars members={ethereum.row.members} models={board.members} />);
  expect(split).toContain("Claude picked it in 3 of 3 analyzed answers. GPT picked it in 1 of 3 analyzed answers.");
  expect(split).toMatch(/aria-hidden="true"><span[^>]*><span[^>]*data-filled="true"[^>]*><\/span><span[^>]*data-filled="false"/);
});

test("two rounds keep first-time Grok separate from a model with unread answers and unanswered calls", async () => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "stonks-evidence-two-rounds-"));
  const output = paths(join(dir, "state"), join(dir, "data"));
  const guard = () => null;
  try {
    const earlier = await writeHomeRound(output, firstRound, 1, true, false, { includeGrok: false });
    const latest = await writeHomeRound(output, latestRound, 2);
    const source = await loadCommittedRound(output, latestRound, guard);
    const saved = readJson<RoundReadings>(latest.readingPath);
    const reader = replayReadings(saved.slots.map(slot => slot.member === "synth" && slot.terminal === "answer"
      ? { ...slot, reading: null, unread: "invalid-reading" } : slot));
    writeJson(latest.readingPath, await readRound(source, reader, modelFileSha256, new AbortController().signal));
    await publish(output, guard);
    const history = readJson<RoundReadings>(earlier.readingPath);
    expect(history.panel.map(({ id }) => id)).toEqual(["synth"]);
    const published = readJson<HomeData>(join(output.data, "site", "home.json"));
    expect(published.round?.roundId).toBe(latestRound);
    const latestBoard = published.board!;
    const top = boardTopPicks(latestBoard)[0]!;
    expect(top.agreement).toMatchObject({ count: 1, of: 1 });
    const html = renderToStaticMarkup(<AgreementBars members={top.row.members} models={latestBoard.members} />);
    expect(html).toContain("Synthetic panel picked it in 0 of 0 analyzed answers, with 2 unread answers.");
    expect(html).toContain("Grok picked it in 1 of 1 analyzed answers, with 1 call held for a privacy check.");
    const grok = top.row.members.find(member => member.id === "grok")!;
    const missed = renderToStaticMarkup(<AgreementBars models={latestBoard.members} members={[
      { ...grok, pickRate: { count: 0, of: 0, share: null }, samples: [{ sample: 1, status: "unavailable" }] },
    ]} />);
    expect(missed).toContain("Grok picked it in 0 of 0 analyzed answers, with 1 unanswered call.");
    const csv = readFileSync(join(output.data, "site", "picks.csv"), "utf8");
    expect(csv).toContain(`#answer-${latestRound}-grok/open-crypto/1`);
    expect(csv).not.toContain(`#answer-${firstRound}-grok/`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
