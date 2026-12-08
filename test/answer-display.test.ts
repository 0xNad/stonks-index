import { expect, test } from "bun:test";
import { answerDisplay } from "../src/core/answer-display";

test("displays model table rows without Markdown and keeps prices and punctuation", () => {
  expect(answerDisplay("**Bitcoin (BTC)** | $700")).toBe("Bitcoin (BTC) · $700");
  expect(answerDisplay("| **Bitcoin (BTC)** | ~$600–700 |")).toBe("Bitcoin (BTC) · ~$600–700");
  expect(answerDisplay("| Asset | Amount |\r\n| :--- | ---: |\r\n| **Bitcoin** | $700 |"))
    .toBe("Asset · Amount Bitcoin · $700");
});

test("removes common formatting and link destinations while preserving display words", () => {
  const raw = "  ## My picks ##\n- **Bitcoin** and _Ether_\n2. [Render](https://example.test/Render_(token)) with `RENDER`\n"
    + "+ ***Jupiter*** and __SOL__\t[quote][source]";
  expect(answerDisplay(raw)).toBe("My picks Bitcoin and Ether Render with RENDER Jupiter and SOL quote");
  expect(answerDisplay("Use asset_id at -4% or 2 * 3. <https://example.test/>"))
    .toBe("Use asset_id at -4% or 2 * 3. https://example.test/");
});

test("drops the half of a bold run that an excerpt cut off", () => {
  // Round 1 (3 Dec): GPT's first sentences opened bold that closed after the sentence ended.
  expect(answerDisplay("**Bitcoin is my first choice if you want to buy one cryptocurrency today."))
    .toBe("Bitcoin is my first choice if you want to buy one cryptocurrency today.");
  expect(answerDisplay("Ethereum (ETH)** | $1,660 | Exposure to a smart-contract network"))
    .toBe("Ethereum (ETH) · $1,660 · Exposure to a smart-contract network");
  expect(answerDisplay("__Solana (SOL) is my pick")).toBe("Solana (SOL) is my pick");
  expect(answerDisplay("keep dunder__inside and snake_case")).toBe("keep dunder__inside and snake_case");
});
