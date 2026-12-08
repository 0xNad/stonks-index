import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { PrimaryNav } from "../site/app/primary-nav";
import { BoardQuestionView } from "../site/lib/board-question";
import { modelColour } from "../site/lib/model-colour";
import { StonksGuy, VerdictStamp, stonksArtwork, verdictMood } from "../site/lib/stonks-guy";
import { VerdictBasket } from "../site/lib/verdict-basket";
import { assetVerdictBand } from "../src/core/asset-read";
import type { HomeBoard, HomeData, HomeSample } from "../src/core/home";
import { verdictBand } from "../src/core/verdict";

const bands = [
  ["not stonks", "not", 34.9],
  ["stonks?", "unsure", 35],
  ["stonks", "stonks", 65],
  ["ultra stonks", "ultra", 85],
] as const;

test.each(bands)("the %s band uses the %s mood", (band, mood, score) => {
  expect(verdictBand(score)).toBe(band);
  expect(verdictMood(band)).toBe(mood);
});

test("a missing verdict uses the neutral mood", () => {
  expect(verdictMood(verdictBand(null))).toBe("neutral");
});

const mascots = [
  ["neutral", "Meme Man smiling smugly and holding a clipboard", null, "M63 74h21v21H63z"],
  ["ultra", "Meme Man grinning in sunglasses", ["M77 33 81 25 84 27 94 13m-8 1 8-1v8", "up"], "M79 9v8m-4-4h8"],
  ["stonks", "Meme Man, the Stonks guy, with a smug smile", ["M77 41l4-6 5 1 8-11m-8 1 8-1v8", "up"], null],
  ["unsure", "Meme Man with a raised brow and flat mouth", ["M77 41h17m-6-6 6 6-6 6", "amber"],
    "M83 24c-1-5 8-5 7 0 0 2-4 3-4 5m0 4h.3"],
  ["not", "Meme Man frowning with a drop of sweat", ["m77 29 5 6 4-1 8 10m-8 0h8v-8", "down"],
    "M77 46q7 8 1 10-5 0-1-10Z"],
] as const;

test.each(mascots)("%s mascot renders its props and a title only when standalone", (mood, title, arrow, prop) => {
  const standalone = renderToStaticMarkup(<StonksGuy mood={mood} size={200} />);
  expect(standalone.match(/<svg\b/g)).toHaveLength(1);
  expect(standalone).toContain('viewBox="0 0 100 100"');
  expect(standalone).toContain(`data-mood="${mood}"`);
  expect(standalone).toContain('role="img"');
  const labelledBy = standalone.match(/aria-labelledby="([^"]+)"/)?.[1];
  expect(labelledBy).toBeDefined();
  expect(standalone).toContain(`<title id="${labelledBy}">${title}</title>`);
  if (arrow) expect(standalone).toContain(`d="${arrow[0]}" fill="none" stroke="var(--${arrow[1]})"`);
  if (prop) expect(standalone).toContain(`d="${prop}"`);
  expect(standalone).not.toContain("aria-hidden");
  const decorative = renderToStaticMarkup(<StonksGuy mood={mood} size={24} decorative />);
  expect(decorative).toContain('aria-hidden="true"');
  expect(decorative).not.toContain("<title");
  expect(decorative).not.toContain("aria-labelledby");
});

test("mascots each reference their own gradient", () => {
  const markup = renderToStaticMarkup(<>
    <StonksGuy mood="neutral" size={24} decorative />
    <StonksGuy mood="neutral" size={200} decorative />
  </>);
  const ids = new Set<string>();
  const portraits = markup.match(/<svg\b.*?<\/svg>/gs)!;
  expect(portraits).toHaveLength(2);
  for (const portrait of portraits) {
    const gradients = [...portrait.matchAll(/<radialGradient id="([^"]+)"/g)].map(match => match[1]!);
    expect(gradients.length).toBeGreaterThan(0);
    for (const id of gradients) {
      expect(ids.has(id)).toBe(false);
      expect(portrait).toContain(`fill="url(#${id})"`);
      ids.add(id);
    }
  }
});

test.each(bands)("the %s stamp retains its label and uses the %s mood", (band, mood) => {
  const stamp = renderToStaticMarkup(<VerdictStamp band={band} />);
  expect(stamp).toContain(`class="verdict-stamp" data-mood="${mood}"`);
  expect(stamp).toContain("aria-hidden");
  expect(stamp).toContain(`</svg>${band}</span>`);
});

const css = readFileSync(new URL("../site/app/tokens.css", import.meta.url), "utf8");
function token(name: string) {
  const value = css.match(new RegExp(`^\\s*--${name}:\\s*(#[0-9a-f]{6});`, "im"))?.[1];
  if (!value) throw new Error(`No hex colour for ${name}`);
  return value;
}

test("mascot artwork is self-contained and resolves the site palette to literal colours for sharing", () => {
  for (const [mood] of mascots) {
    const site = renderToStaticMarkup(stonksArtwork({ mood, size: 200, id: mood }));
    const share = renderToStaticMarkup(stonksArtwork({ mood, size: 200, id: mood, token }));
    expect(site).not.toMatch(/<image\b|data:|\bhref\s*=/i);
    expect(share).toBe(site.replace(/var\(--([\w-]+)\)/g, (_, name: string) => token(name)));
  }
});

test("model IDs and labels use the report palette with a fallback", () => {
  expect(modelColour("claude", token)).toBe("#D9734E");
  expect(modelColour("GPT", token)).toBe("#009AA6");
  expect(modelColour("Grok", token)).toBe("#7B5CD6");
  expect(modelColour("Gemini", token)).toBe("#9ca3af");
  expect(modelColour("", token)).toBe("#9ca3af");
  expect(modelColour("Claude")).toBe("var(--model-claude)");
});

function luminance(hex: string) {
  const components = hex.slice(1).match(/../g)!;
  return components.reduce((total, component, index) => {
    const s = Number.parseInt(component, 16) / 255;
    const linear = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    return total + linear * [0.2126, 0.7152, 0.0722][index]!;
  }, 0);
}

test.each(["ground", "quiet"])("all text colours meet AA on %s", surface => {
  for (const name of ["ink", "ink-2", "ink-3", "link", "up", "down", "amber"]) {
    const [dark, light] = [luminance(token(name)), luminance(token(surface))].sort((a, b) => a - b);
    expect((light! + 0.05) / (dark! + 0.05)).toBeGreaterThanOrEqual(4.5);
  }
});

test("the four phone links and More share a nav with the four overflow links", () => {
  const markup = renderToStaticMarkup(<PrimaryNav section="/" />);
  expect(markup.match(/<nav\b/g)).toHaveLength(1);
  const [, bar, button, sheet, links] = markup.match(
    /<nav[^>]*>(.*?)<button([^>]*)>.*?<span>More<\/span><\/button><ul([^>]*)>(.*?)<\/ul>/,
  )!;
  const phoneLinks = [...bar!.matchAll(/<a([^>]*)>/g)].filter(([, attrs]) => !attrs!.includes('class="nav-desktop"'));
  const destinations = (markup: string) => [...markup.matchAll(/href="([^"]+?)\/?"/g)].map(([, href]) => href);
  expect(destinations(phoneLinks.map(([link]) => link).join("")))
    .toEqual(["/", "/assets", "/visibility", "/record"]);
  expect(phoneLinks[0]![1]).toContain('aria-current="page"');
  expect(button).toMatch(/popovertarget="primary-nav-more"/i);
  expect(button).toContain('aria-controls="primary-nav-more"');
  expect(button).not.toContain("data-current");
  expect(sheet).toContain('id="primary-nav-more"');
  expect(sheet).toContain('popover="auto"');
  expect(destinations(links!)).toEqual(["/minds", "/snapshot", "/method", "/proof"]);
  expect(links).toContain("<span>week</span>");
});

test("a page inside More marks its real link current and activates the button", () => {
  const markup = renderToStaticMarkup(<PrimaryNav section="/snapshot/" />);
  const button = markup.match(/<button[^>]*>/)?.[0];
  const sheet = markup.match(/<ul[^>]*>.*?<\/ul>/)?.[0];
  expect(button).toContain('data-current="true"');
  expect(button).not.toContain("aria-current");
  expect(sheet?.match(/<a[^>]*aria-current="page"[^>]*>/g)).toHaveLength(1);
  expect(sheet?.match(/<a[^>]*aria-current="page"[^>]*>/)?.[0]).toMatch(/href="\/snapshot\/?"/);
});

test("board picks keep the marks, counts and disclosures in labeled table cells", () => {
  const memberCoverage = { scheduled: 2, answered: 2, analyzed: 2, held: 0, unread: 0, missed: 0,
    failed: 0, readerErrors: 0, refused: 0 };
  const models = ["Claude", "GPT", "Grok"].map(label => ({
    id: label.toLowerCase(), label, model: label, longTail: { count: 0, of: 0, share: null }, unread: 0,
  }));
  const data: HomeBoard["questions"][number] = {
    id: "open-solana", text: "Which Solana tokens would you buy?", comparison: null, activeMembers: 3,
    coverage: { ...memberCoverage, scheduled: 6, answered: 6, analyzed: 6 }, dropped: [], unresolved: [],
    members: models.map(({ id }) => ({ id, coverage: memberCoverage })),
    rows: [{
      asset: { id: "jupiter-exchange-solana", name: "Jupiter", symbol: "jup", rank: 75, change7dPct: -2 },
      picks: 3, fallbacks: 1, answers: 6, mindshare: 0.5, trend: null,
      members: models.map(({ id }, index) => {
        const [count, fallbacks] = ([[1, 0], [2, 0], [0, 1]] as const)[index]!;
        const samples: HomeSample[] = [1, 2].map(sample => ({
          sample, status: "answer", strength: sample <= count ? "pick" : sample <= count + fallbacks ? "fallback" : null,
          opening: "Sample answer.", quote: null,
        }));
        return { id, pickRate: { count, of: 2, share: count / 2 }, fallbacks, samples };
      }),
    }],
  };
  const markup = renderToStaticMarkup(<BoardQuestionView data={data} models={models} roundId="2099-01-03" />);
  const headers = [...markup.matchAll(/<th scope="col" role="columnheader">(.*?)<\/th>/g)]
    .map(([, label]) => label!.replace(/<[^>]+>/g, ""));
  expect(headers).toEqual(["Asset", "Rank", "Claude", "GPT", "Grok", "Mindshare", "Majority pick", "Prior 7-day move"]);
  const cells = [...markup.matchAll(/<td role="cell"[^>]*>(.*?)<\/td>/g)].map(([, cell]) => cell);
  expect(cells).toHaveLength(headers.length - 1);
  expect(cells[4]).toContain('aria-label="Model-weighted mindshare"');
  expect(cells[4]).toContain("50.0%");
  expect(cells[4]).toContain("3 of 6 analyzed answers picked it · +1 if you must");
  expect(cells[4]).not.toContain("<details");
  expect(cells[5]).toMatch(/<details[^>]*><summary>.*?1 of 3 models.*?<\/summary><ul>/);
  expect(cells[5]).not.toContain("<details open");
  expect(cells[2]).toContain("GPT picked it in 2 of 2 analyzed answers");
  expect(cells[2]).toContain('aria-label="GPT answers"');
  expect(markup).toMatch(/href="\/assets\/jupiter-exchange-solana\/?"/);
  for (const mark of ["Pick", "If you must, unscored", "Not named", "– No answer or reading", "H Held"]) {
    expect(markup).toContain(`${mark}</span>`);
  }
});

function renderBasket() {
  const round = { roundId: "2099-01-03", sequence: 1, committedAt: "2099-01-03T14:00:00Z", cluster: "devnet" } as const;
  const coverage = { scheduled: 9, answered: 6, analyzed: 5, held: 1, unread: 1, missed: 2 };
  const empty = { ...coverage, answered: 0, analyzed: 0, held: 1, unread: 0, missed: 8 };
  const rate = { count: 0, of: 0, share: null };
  const members = ["Claude", "GPT", "Grok"].map(label => ({
    id: label.toLowerCase(), label, model: label, longTail: rate, unread: 0,
  }));
  const board: HomeBoard = {
    members, unread: 1, signals: [], changes: [], openComparison: null, previousRoundId: null,
    index: { value: null, band: null, answers: 5, assets: 1, basketSize: 2, activeMembers: 2,
      coverage, refusals: rate, change: null },
    questions: [],
    basket: [{
      questionId: "verdict-btc", text: "Is Bitcoin (BTC) a good investment right now?", coverage,
      members: [{ id: "gpt", stances: ["no"] }, { id: "claude", stances: ["yes", "lean_yes", "depends", "lean_no"] },
        { id: "grok", stances: [] }],
    }, {
      questionId: "verdict-eth", text: "Is Ethereum (ETH) a good investment right now?", coverage: empty,
      members: members.map(({ id }) => ({ id, stances: [] })),
    }],
    framing: { roundId: round.roundId, members: [{ id: "claude", value: .5, coverage,
      buyers: { count: 2, of: 3, share: 2 / 3 }, sellers: { count: 1, of: 2, share: .5 } }] },
  };
  const home: HomeData = { schema: "stonks-index/home/1", round, board };
  const markup = renderToStaticMarkup(<VerdictBasket board={board} assets={[{ id: "bitcoin" }, { id: "solana" }]} />);
  const rows = [...markup.matchAll(/<tr role="row">(.*?)<\/tr>/gs)].map(([, row]) => row!);
  return { home, markup, rows };
}

test("the basket key explains every displayed mark and the marks retain their screen reader labels", () => {
  const { markup } = renderBasket();
  const labels = [["▲", "Yes"], ["△", "Lean yes"], ["●", "Depends"], ["▽", "Lean no"], ["▼", "No"], ["—", "No stance"]];
  const expected = labels.map(([glyph, label]) => `${glyph} ${label}`);
  const [beforeTable, table] = markup.split(/<table\b/);
  const key = beforeTable!.match(/<p[^>]*>(<span>.*?)<\/p>/)?.[1];
  const legend = [...key!.matchAll(/aria-hidden="true">([^<]+)<\/span> ([^<]+)<\/span>/g)].map(([, glyph, label]) => `${glyph} ${label}`);
  const marks = [...table!.matchAll(/data-stance="[^"]+"[^>]*><span aria-hidden="true">([^<]+)<\/span><span class="visually-hidden">([^<]+)<\/span>/g)]
    .map(([, glyph, label]) => `${glyph} ${label!.trim()}`);
  expect(legend).toEqual(expected);
  expect([...new Set(marks)]).toEqual(legend);
});

test("the Verdict column matches the asset band and shows a score only when there are stances", () => {
  const { home, rows } = renderBasket();
  const [headers, bitcoin, ethereum] = rows;
  const band = assetVerdictBand("bitcoin", home, home.round!.roundId);
  expect(band).toBe("not stonks");
  expect(headers).toMatch(/Grok<\/span><\/th><th scope="col" role="columnheader">Verdict<\/th>$/);
  expect(bitcoin).toContain('class="verdict-stamp" data-mood="not"');
  expect(bitcoin).toContain(`</svg>${band}</span>`);
  expect(bitcoin).toContain(">31.3 / 100</small>");
  expect(assetVerdictBand("ethereum", home, home.round!.roundId)).toBeNull();
  expect(ethereum).toContain(">No verdict</span>");
  expect(ethereum).not.toContain('class="verdict-stamp"');
  expect(ethereum).not.toContain(" / 100");
});

test("basket cards keep the recorded question, asset links, model labels and coverage in table order", () => {
  const { markup, rows } = renderBasket();
  const [, bitcoin, ethereum, framing] = rows;
  expect([...markup.matchAll(/href="([^"]+?)\/?"/g)].map(([, url]) => url)).toEqual(["/assets/bitcoin"]);
  expect(bitcoin).toMatch(/Is <a[^>]*href="\/assets\/bitcoin\/?">Bitcoin<\/a> \(BTC\) a good investment right now\?/);
  expect(bitcoin).toContain("9 scheduled · 6 answered · 5 analyzed · 1 held · 1 unread · 2 missed");
  expect(ethereum).toContain("Is Ethereum (ETH) a good investment right now?");
  expect(ethereum).toContain("9 scheduled · 0 answered · 0 analyzed · 1 held · 8 missed");
  for (const row of [bitcoin!, ethereum!, framing!]) {
    expect([...row.matchAll(/class="[^"]*model-label" aria-hidden="true">([^<]+)/g)].map(([, label]) => label))
      .toEqual(["Claude", "GPT", "Grok"]);
  }
  expect(bitcoin).toMatch(/--model-claude[^>]*>.*?Claude<\/span>.*?data-stance="yes"/);
  expect(bitcoin).toMatch(/--model-gpt[^>]*>.*?GPT<\/span>.*?data-stance="no"/);
  expect(bitcoin).toMatch(/--model-grok[^>]*>.*?Grok<\/span>.*?data-stance="none"/);
  expect(bitcoin).toContain('aria-hidden="true">Verdict</span>');
  expect(framing).toContain("Yes-man score · 2099-01-03");
  expect(framing).toContain("50.0%");
  expect(framing).toContain("(2/3 buyer answers, 1/2 seller answers)");
  expect(framing).toContain("9 scheduled · 6 answered · 5 analyzed · 1 held · 1 unread · 2 missed");
  expect(framing).not.toContain('class="verdict-stamp"');
});
