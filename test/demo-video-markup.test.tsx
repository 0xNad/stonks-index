import { expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "next/dist/compiled/node-html-parser";
import { renderToStaticMarkup } from "react-dom/server";
import { TokenResult } from "../site/app/visibility/token-result";
import { TokenSearch } from "../site/app/visibility/token-search";
import { badgeSiteOrigin } from "../site/lib/badge-data";
import { answerTextPath, tokenDetailPath } from "../site/lib/static-details";
import type { FullAnswer, TokenDetail } from "../site/lib/static-details";
import { readVisibilityPayload } from "../site/lib/visibility-data";
import { searchVisibility, visibilitySearchIndex } from "../src/core/visibility";
import { answerAnchor } from "../src/core/answer-links";
import { answerDisplay } from "../src/core/answer-display";
import type { AssetPayload } from "../src/core/asset-page";
import type { Proof } from "../src/core/types";
import { explorerUrl } from "../site/lib/proof-files";
import { fps, planTour, tour } from "../src/demo-video";
import type { Target } from "../src/demo-video";

const exported = join(import.meta.dir, "../site/out");
const origin = "https://example.test";
type Element = ReturnType<typeof parse>;

function find(root: Element, { selector, text }: Pick<Target, "selector" | "text">): Element | undefined {
  try {
    const candidates = root.parentNode?.querySelectorAll(selector).includes(root) ? [root] : root.querySelectorAll(selector);
    return candidates.find(node => text === undefined || node.textContent.replace(/\s+/g, " ").includes(text));
  } catch (error) {
    throw new Error(`Could not validate tour selector ${selector}`, { cause: error });
  }
}

function requireTarget(document: Element, target: Target, url: URL): Element {
  const scope = target.within === "fragment" ? document.querySelector(`[id="${url.hash.slice(1)}"]`)
    : target.within ? find(document, target.within) : document;
  const element = scope && (find(scope, target) ?? (target.fallback && find(scope, target.fallback)));
  if (!element) throw new Error(`${url.pathname}${url.hash} is missing tour target ${target.selector}`);
  return element;
}

function loadPage(url: URL) {
  const document = parse(readFileSync(join(exported, url.pathname, "index.html"), "utf8"));
  requireTarget(document, { selector: "main h1#content" }, url);
  return document;
}

function showSearchResults(query: string, search: Element) {
  const [round] = readVisibilityPayload().rounds;
  if (!round) throw new Error("The demo export needs a visibility round");
  const index = visibilitySearchIndex(searchVisibility(round.assets, query));
  search.parentNode.replaceWith(renderToStaticMarkup(<TokenSearch index={index} models={round.models} questions={round.questions}
    round={round.sequence} roundId={round.roundId} openAnswers={round.openAnswers} badgeOrigin={badgeSiteOrigin()}
    hasTrending={true} priorAssets={[]} />));
}

function publicJson<T>(file: string): T {
  return JSON.parse(readFileSync(join(exported, file), "utf8")) as T;
}

function openDisclosure(summary: Element, url: URL) {
  const details = summary.parentNode;
  details.setAttribute("open", "");
  const tokenId = details.parentNode.getAttribute("data-token-id");
  if (tokenId) {
    const round = readVisibilityPayload().rounds[0]!;
    const detail = publicJson<TokenDetail>(tokenDetailPath(round.roundId, tokenId));
    details.insertAdjacentHTML("beforeend", renderToStaticMarkup(<TokenResult {...detail} models={round.models}
      questions={round.questions} round={round.sequence} openAnswers={round.openAnswers} badgeOrigin={badgeSiteOrigin()} />));
  } else if (summary.textContent === "Full answer") {
    const asset = publicJson<AssetPayload>("assets.json").assets.find(({ id }) => url.pathname === `/assets/${id}/`);
    const quote = asset?.quotes.find(({ roundId, slotId }) => details.getAttribute("id") === answerAnchor(roundId, slotId));
    if (!quote) throw new Error("Missing quote for the full answer disclosure");
    const { answer } = publicJson<FullAnswer>(answerTextPath(quote.roundId, quote.slotId));
    details.insertAdjacentHTML("beforeend", renderToStaticMarkup(<div>{answerDisplay(answer)}</div>));
  }
}

test.skipIf(!existsSync(join(exported, "index.html")))("the Board demo label shows the recorder's planned duration", () => {
  const url = new URL("/", origin);
  const link = requireTarget(loadPage(url), { selector: 'section[aria-labelledby="judge-walkthrough"] a[href="/demo/stonks-index-demo.mp4"]' }, url);
  const time = /^Watch the demo \((\d+):([0-5]\d)\)$/.exec(link.textContent);
  expect(time).not.toBeNull();
  const plannedFrames = planTour(tour).reduce((sum, step) => sum + step.frameCount, 0);
  expect(Number(time![1]) * 60 + Number(time![2])).toBe(plannedFrames / fps);
});

test.skipIf(!existsSync(join(exported, "index.html")))("the exported judge walkthrough links to a pick, its receipt, the data and the video", () => {
  const json = (file: string) => JSON.parse(readFileSync(join(exported, file), "utf8"));
  const document = loadPage(new URL("/", origin));
  const walkthrough = requireTarget(document, { selector: 'section[aria-labelledby="judge-walkthrough"]' }, new URL("/", origin));
  expect(walkthrough.querySelector("h2")?.textContent).toBe("New here? 3 minutes");
  expect(walkthrough.querySelectorAll("ol li")).toHaveLength(3);
  const links = walkthrough.querySelectorAll("a");
  expect(links).toHaveLength(4);
  const [video, answer, receipt, data] = links.map(link => new URL(link.getAttribute("href")!, origin)) as [URL, URL, URL, URL];

  expect(video.pathname).toBe("/demo/stonks-index-demo.mp4");
  expect(statSync(join(exported, video.pathname)).size).toBeGreaterThan(0);

  const { assets } = json("assets.json") as AssetPayload;
  const newestPickRound = assets.flatMap(({ quotes, questions }) => quotes
    .filter(quote => quote.strength === "pick" && questions.some(({ id, group }) => id === quote.questionId && group === "open"))
    .map(({ roundId }) => roundId))
    .sort().findLast(roundId => existsSync(join(exported, `proof-files/proofs/${roundId}.json`)));
  expect(newestPickRound).toBeDefined();
  const asset = assets.find(({ id }) => answer.pathname === `/assets/${id}/`);
  const quote = asset?.quotes.find(({ roundId, slotId }) => answer.hash === `#answer-${roundId}-${slotId}`);
  expect(quote?.roundId).toBe(newestPickRound!);
  expect(quote?.strength).toBe("pick");
  expect(asset?.questions.find(({ id }) => id === quote?.questionId)?.group).toBe("open");
  const answerTarget = requireTarget(loadPage(answer), { selector: `[id="${answer.hash.slice(1)}"]` }, answer);
  expect(answerTarget.textContent).toBe("Full answer");
  expect(publicJson<FullAnswer>(answerTextPath(quote!.roundId, quote!.slotId)).answer).toBe(quote!.answer);

  const { roundId } = quote!;
  expect(receipt.pathname + receipt.hash).toBe(`/proof/#${roundId}`);
  const row = requireTarget(loadPage(receipt), { selector: `[id="${roundId}"]` }, receipt);
  const proof = json(`proof-files/proofs/${roundId}.json`) as Proof;
  expect(row.querySelector("a.icon-link")?.getAttribute("href")).toBe(explorerUrl(proof));
  const answersBytes = readFileSync(join(exported, `proof-files/rounds/${roundId}.answers.json`));
  expect(Bun.SHA256.hash(answersBytes, "hex")).toBe(proof.answersSha256);
  const slot = JSON.parse(answersBytes.toString()).slots.find(({ id }: { id: string }) => id === quote!.slotId);
  expect(slot.answer.text).toBe(quote!.answer);

  expect(data.pathname).toBe("/data/");
  const dataPage = loadPage(data);
  for (const file of ["picks.csv", "coverage.csv", "feed.json", "feed.xml", "llms.txt"]) {
    expect(dataPage.querySelector(`a[href="/${file}"]`)).not.toBeNull();
    expect(statSync(join(exported, file)).size).toBeGreaterThan(0);
  }
});

// Run after site:build to check production markup without launching or hydrating a browser.
test.skipIf(!existsSync(join(exported, "index.html")))("every tour selector resolves in the export or its interactive state", () => {
  let url = new URL("/", origin);
  let document = loadPage(url);
  for (const { route, action } of tour) {
    if (url.pathname !== route || action.kind === "load") {
      url = new URL(route, origin);
      document = loadPage(url);
    }
    if ("target" in action) {
      const target = requireTarget(document, action.target, url);
      if (action.kind === "search") {
        showSearchResults(action.query, target);
        requireTarget(document, action.result, url);
      }
      if (action.kind === "click") {
        if (target.tagName === "SUMMARY") openDisclosure(target, url);
        if (target.getAttribute("role") === "tab") {
          for (const tab of document.querySelectorAll('[role="tab"]')) tab.setAttribute("aria-selected", String(tab === target));
          for (const panel of document.querySelectorAll('[role="tabpanel"]')) {
            if (panel.id === target.getAttribute("aria-controls")) panel.removeAttribute("hidden");
            else panel.setAttribute("hidden", "");
          }
        }
        if (action.to) {
          url = new URL(target.getAttribute("href") ?? "", origin);
          expect(url.pathname).toBe(action.to);
          document = loadPage(url);
        }
        if (action.show) requireTarget(document, action.show, url);
      }
    }
    if (action.kind === "wait-for-proof") {
      expect(() => requireTarget(document, action.result, url)).toThrow();
      const status = requireTarget(document, { selector: '[role="status"]', within: "fragment" }, url);
      status.insertAdjacentHTML("beforeend", "<p>Example verification result.</p>");
      requireTarget(document, action.result, url);
      requireTarget(document, action.show, url);
    }
  }
});
