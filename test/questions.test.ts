import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { homeQuestionLabels } from "../src/core/home";
import { TOKENIZED_SCOPES } from "../src/readings/registry";
import { OPEN, QS1, QS2, QUESTION_SETS, questionCount, questionSetFor, questionsFor } from "../src/questions";

const basket = Array.from({ length: 6 }, (_, index) => ({ id: `coin-${index}`, name: `Coin ${index}`, symbol: `c${index}` }));
const addedIds = ["open-commodities", "open-indices", "open-small", "open-undervalued"];

test("qs-1 stays frozen as committed in every round file", () => {
  const committed = JSON.parse(readFileSync("data/rounds/2026-12-07.answers.json", "utf8")) as {
    questionSet: string; questions: { group: string }[];
  };
  expect(committed.questionSet).toBe("qs-1");
  expect(committed.questions.filter(({ group }) => group === "open")).toEqual([...QS1.open]);
});

test("the 9 Dec round activates qs-2 with qs-1's open questions plus four", () => {
  const set = questionSetFor("2026-12-09");
  expect(set).toBe(QS2);
  expect(set.id).toBe("qs-2");
  expect(set.open.slice(0, QS1.open.length)).toEqual([...QS1.open]);
  expect(set.open.slice(QS1.open.length).map(({ id }) => id)).toEqual(addedIds);
  expect(new Set(QUESTION_SETS.map(({ id }) => id)).size).toBe(QUESTION_SETS.length);
  expect(new Set(set.open.map(({ id }) => id)).size).toBe(set.open.length);
});

test("the 8 Dec round and earlier rounds keep qs-1", () => {
  for (const id of ["2026-12-03", "2026-12-07", "2026-12-08"]) expect(questionSetFor(id)).toBe(QS1);
});

test("the 9 Dec slate asks each new open question once", () => {
  const questions = questionsFor(questionSetFor("2026-12-09"), 7, basket);
  expect(questions.filter(({ id }) => addedIds.includes(id)).map(({ id, group }) => [id, group]))
    .toEqual(addedIds.map(id => [id, "open"]));
});

test("question counts follow the set: 13 and 17 on a daily round, 17 and 21 on a framing day", () => {
  for (const [set, daily, framing] of [[QS1, 13, 17], [QS2, 17, 21]] as const) {
    expect(questionCount(set, 2)).toBe(daily);
    expect(questionCount(set, 8)).toBe(framing);
    expect(questionsFor(set, 2, basket)).toHaveLength(daily);
    expect(questionsFor(set, 8, basket)).toHaveLength(framing);
  }
});

test("every open question has a board label, and commodity and index questions resolve in a tokenized scope", () => {
  expect(Object.keys(homeQuestionLabels).sort()).toEqual(OPEN.map(({ id }) => id).sort());
  expect(Object.keys(TOKENIZED_SCOPES).sort()).toEqual(["open-commodities", "open-indices", "open-stocks"]);
});
