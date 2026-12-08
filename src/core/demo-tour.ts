export const fps = 30;
export const openingCaption = "Stonks Index turns daily AI answers into a board traders can compare.";
export const closingCaption = "The result shows whether the check could confirm the published answers.";

type Match = { selector: string; text?: string };
export type Target = Match & { within?: Match | "fragment"; fallback?: Match };
export type Action =
  | { kind: "load" }
  | { kind: "scroll"; target: Target }
  | { kind: "scroll"; pixels: number }
  | { kind: "click"; target: Target; to?: string; show?: Target }
  | { kind: "search"; target: Target; query: string; result: Target }
  | { kind: "wait-for-proof"; result: Target; show: Target };

export type Step = { route: string; action: Action; caption: string; seconds: number };

const jupiterId = "jupiter-exchange-solana";
const jupiter = `/assets/${jupiterId}/`;
const roundStats = 'section[aria-label="Round stats"]';
const solanaTab = '[role="tab"][id$="-open-solana"]';
const solanaPanel = '[role="tabpanel"][id$="-panel-open-solana"]:not([hidden])';
const jupiterBadge = `img[src="/badges/${jupiterId}.svg"]`;
const jupiterResult = `section[aria-labelledby="find-token"] > article[data-token-id="${jupiterId}"]`;
const gptQuote = {
  selector: 'section[aria-labelledby="asset-words"] li[data-question="open-solana"][data-strength="pick"]', text: "GPT ·",
};
const proofRow = { selector: ".proof-row", within: "fragment" } as const;

export const tour: readonly Step[] = [
  { route: "/", action: { kind: "load" }, caption: openingCaption, seconds: 7 },
  { route: "/", action: { kind: "scroll",
    target: { selector: 'section[aria-labelledby="todays-read"]', fallback: { selector: ".page-head" } } },
    caption: "The Board leads with what the models agreed to buy and the Stonks Index.", seconds: 8 },
  { route: "/", action: { kind: "scroll", target: { selector: "#top-picks" } },
    caption: "Top picks by question show what the models picked for each question.", seconds: 7 },
  { route: "/", action: { kind: "scroll", target: { selector: roundStats } },
    caption: "Round stats show panel participation and how the Stonks Index was calculated.", seconds: 7 },
  { route: "/", action: { kind: "click", target: { selector: `${roundStats} summary`, text: "Coverage and calculation" },
    show: { selector: `${roundStats} details[open]` } },
    caption: "Coverage shows how many verdict calls had answers the reader could analyze.", seconds: 9 },
  { route: "/", action: { kind: "click", target: { selector: solanaTab },
    show: { selector: `section[aria-labelledby="board"]:has(${solanaTab}[aria-selected="true"])` } },
    caption: "The Solana tab compares answers from models asked the same question.", seconds: 6 },
  { route: "/", action: { kind: "scroll", target: { selector: solanaPanel } },
    caption: "Each question shows its answer coverage alongside any resolved picks.", seconds: 7 },
  { route: "/", action: { kind: "scroll",
    target: { selector: 'section[aria-labelledby="basket"]' } },
    caption: "The verdict basket compares model stances and shows where verdicts are missing.", seconds: 9 },
  { route: jupiter, action: { kind: "scroll", target: { selector: "main:has(#asset-read) > .page-head",
    fallback: { selector: 'section[aria-labelledby="asset-history"]' } } },
    caption: "Jupiter’s page leads with the models’ verdict, then how often they named or picked it.", seconds: 8 },
  { route: jupiter, action: { kind: "scroll", target: { selector: "h2", text: "Solana safety" } },
    caption: "Solana safety shows which pool and token checks are available.", seconds: 7 },
  { route: jupiter, action: { kind: "scroll", target: { selector: "#asset-words" } },
    caption: "The excerpts show what each model actually said about Jupiter.", seconds: 6 },
  { route: jupiter, action: { kind: "click", target: { selector: "details > summary", text: "Full answer", within: gptQuote },
    show: { selector: "details[open] > div", within: gptQuote } },
    caption: "The full GPT answer lets traders read the pick in context.", seconds: 9 },
  { route: "/visibility/", action: { kind: "search", target: { selector: "#token-search" },
    query: "Jupiter", result: { selector: jupiterResult } },
    caption: "Search Visibility by name, ticker or CoinGecko ID.", seconds: 5 },
  { route: "/visibility/", action: { kind: "click", target: { selector: `${jupiterResult} > details > summary` },
    show: { selector: `${jupiterResult} ${jupiterBadge}` } },
    caption: "Visibility counts mentions and picks so teams can see if AI names their token.", seconds: 5 },
  { route: "/visibility/", action: { kind: "click", target: { selector: "summary", text: "Embed",
    within: { selector: jupiterResult } }, show: { selector: `div:has(> a > ${jupiterBadge}):has(> details[open])`,
    within: { selector: jupiterResult } } },
    caption: "The badge lets token teams share how many models picked their token.", seconds: 8 },
  { route: "/record/", action: { kind: "scroll", target: { selector: "h2", text: "Majority pick outcomes" } },
    caption: "Record shows each pick’s target closes, returns and any missing prices.", seconds: 9 },
  { route: "/", action: { kind: "click", target: { selector: 'a.proof-chip[href^="/proof/#"]' },
    to: "/proof/", show: proofRow },
    caption: "A Solana transaction timestamps the answer fingerprint before returns exist.", seconds: 8 },
  { route: "/proof/", action: { kind: "click", target: { selector: 'button[aria-label^="Verify round"]',
    within: "fragment" }, show: proofRow },
    caption: "Verify checks the published answers against the fingerprint on Solana.", seconds: 5 },
  { route: "/proof/", action: { kind: "wait-for-proof",
    result: { selector: '.verify-block [role="status"]:not(:empty)', within: "fragment" }, show: proofRow },
    caption: closingCaption, seconds: 9 },
];

export function planTour(steps: readonly Step[]) {
  if (steps[0]?.caption !== openingCaption || steps.at(-1)?.caption !== closingCaption) {
    throw new Error("The demo must use the specified opening and closing captions");
  }
  let startFrame = 0;
  const plan = steps.map((step, index) => {
    if (!step.caption.trim() || /\p{Nd}/u.test(step.caption) || step.caption.length >= 90) {
      throw new Error(`Invalid demo caption on step ${index + 1}`);
    }
    if (!Number.isInteger(step.seconds) || step.seconds <= 0) {
      throw new Error(`Invalid demo duration on step ${index + 1}`);
    }
    const frameCount = step.seconds * fps;
    const shot = { ...step, startFrame, frameCount };
    startFrame += frameCount;
    return shot;
  });
  if (startFrame > 180 * fps) {
    throw new Error("The demo must run for at most 180 seconds");
  }
  return plan;
}

export const demoPlan = planTour(tour);
export const demoDurationSeconds = demoPlan.reduce((frames, step) => frames + step.frameCount, 0) / fps;
