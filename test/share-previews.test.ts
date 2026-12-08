import { expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AssetPayload } from "../src/core/asset-page";
import type { FeedPayload } from "../src/core/feed";
import type { HomeData } from "../src/core/home";
import { todaysRead } from "../src/core/home-read";
import { xmlText } from "../src/core/xml";
import { assetHref } from "../site/lib/asset-display";
import { prepareHome } from "../site/lib/home-export";
import { homeShare } from "../site/lib/share-content";
import { prepareProofs } from "../site/scripts/prepare-proofs";
import { publish } from "../src/publish";
import { loadCommittedRound } from "../src/reader";
import type { RoundReadings } from "../src/readings";
import { scoreRound, writeRoundScores } from "../src/scores";
import { paths, readJson } from "../src/storage";
import { firstRound, latestRound, writeHomeRound } from "./fixtures/home-rounds";

const repo = resolve(import.meta.dir, "..");
const origin = "https://board.example.invalid";
const fixedPaths = ["/", "/assets/", "/visibility/", "/data/", "/feed/", "/house/",
  "/method/", "/minds/", "/proof/", "/record/", "/snapshot/"];

function prepareProject(root: string) {
  const site = join(root, "site");
  mkdirSync(site);
  for (const file of ["app", "lib", "fonts", "next.config.ts", "tsconfig.json", "public/vercel.json"]) {
    cpSync(join(repo, "site", file), join(site, file), { recursive: true });
  }
  for (const file of ["src", "design/fonts", "package.json", "bun.lock", "tsconfig.json"]) {
    cpSync(join(repo, file), join(root, file), { recursive: true });
  }
  symlinkSync(join(repo, "node_modules"), join(root, "node_modules"), "dir");
}

// Each fixture export runs a full Next build, which takes longer than the default five-second test limit.
const fixtureBuildTimeout = 180_000;

async function buildFixture(root: string, origin: string | undefined) {
  const data = join(root, "data");
  const site = join(root, "site");
  prepareHome(data, site);
  prepareProofs(data, site);
  const discovery = Bun.spawnSync(["/bin/zsh", "-f", join(repo, "scripts/launchd/node-bin.zsh")]);
  if (discovery.exitCode !== 0) throw new Error(discovery.stderr.toString().trim());
  const nodeBin = discovery.stdout.toString().trim();
  // Webpack resolves the offline fixture's symlink to the existing install.
  const build = Bun.spawn([join(nodeBin, "node"), "node_modules/next/dist/bin/next", "build", "site", "--webpack"], {
    cwd: root,
    env: { ...process.env, STONKS_SITE_ORIGIN: origin, STONKS_SITE_DATA_DIR: data,
      NEXT_TELEMETRY_DISABLED: "1", NEXT_IGNORE_INCORRECT_LOCKFILE: "1" },
    stderr: "pipe", stdout: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    build.exited, new Response(build.stdout).text(), new Response(build.stderr).text(),
  ]);
  if (code !== 0) throw new Error(`Fixture build exited ${code}\n${stdout}\n${stderr}`);
  return stdout + stderr;
}

function exportedPreviews(root: string, assetIds: string[], origin: string) {
  const output = join(root, "site", "out");
  const routes = [...fixedPaths, ...assetIds.map(assetHref)];
  const imagePaths = routes.map(route => `${route}opengraph-image`);
  const images = [...new Bun.Glob("**/opengraph-image").scanSync({ cwd: output })];
  expect(images.sort()).toEqual(imagePaths.map(path => path.slice(1)).sort());
  for (const route of routes) {
    const markup = readFileSync(join(output, route, "index.html"), "utf8").split("</head>")[0]!;
    expect(markup).toContain("<title>");
    expect(markup).toContain('<meta name="description" content="');
    expect(markup).toContain('<link rel="alternate" type="application/rss+xml"');
    expect(markup).toContain(`<link rel="canonical" href="${origin}${route}"/>`);
    expect(markup).toContain(`<meta property="og:url" content="${origin}${route}"/>`);
    expect(markup).toContain('<meta property="og:type" content="website"/>');
    expect(markup).toContain('<meta property="og:site_name" content="Stonks Index"/>');
    expect(markup).toContain('<meta name="twitter:card" content="summary_large_image"/>');
    for (const field of ["title", "description", "image:alt"]) {
      expect(markup).toMatch(new RegExp(`<meta property="og:${field}" content="[^"]+"`));
      expect(markup).toMatch(new RegExp(`<meta name="twitter:${field}" content="[^"]+"`));
    }
    for (const tag of ['property="og:image"', 'name="twitter:image"']) {
      expect(markup.match(new RegExp(tag, "g"))).toHaveLength(1);
      expect(markup).toContain(`<meta ${tag} content="${origin}${route}opengraph-image"/>`);
    }
    expect(markup).toContain('<meta property="og:image:width" content="1200"/>');
    expect(markup).toContain('<meta property="og:image:height" content="630"/>');
    const png = readFileSync(join(output, route, "opengraph-image"));
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(png.subarray(12, 16).toString()).toBe("IHDR");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  }
  return output;
}

function imageAlt(output: string, path: string) {
  const markup = readFileSync(join(output, path, "index.html"), "utf8").split("</head>")[0]!;
  return markup.match(/<meta property="og:image:alt" content="([^"]+)"/)?.[1];
}

function pageBody(output: string, path: string) {
  const markup = readFileSync(join(output, path, "index.html"), "utf8").split("</head>")[1]!;
  return markup.replace(/<script\b[\s\S]*?<\/script>|<!--[^]*?-->/g, "");
}

function expectHomeShareDescription(output: string, description: string) {
  const markup = readFileSync(join(output, "index.html"), "utf8").split("</head>")[0]!;
  expect(markup).toContain(`<meta property="og:description" content="${description}"/>`);
  expect(markup).toContain(`<meta name="twitter:description" content="${description}"/>`);
}

test("the static export shares published readings and keeps pending previews honest with relative URLs", async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stonks-share-test-"));
  try {
    prepareProject(root);
    const fixture = paths(join(root, "state"), join(root, "data"));
    const { readingPath } = await writeHomeRound(fixture, firstRound, 1);
    const committed = await loadCommittedRound(fixture, firstRound, () => null);
    const noPrices = async () => { throw new Error("A pending round must not fetch prices"); };
    const scores = await scoreRound(readJson<RoundReadings>(readingPath), committed,
      { priceHistory: noPrices, priceRange: noPrices }, committed.proof.blockTime * 1_000 - 1,
      new AbortController().signal, null);
    await writeRoundScores(fixture.data, scores);
    await publish(fixture, () => null, origin);
    const assetsFile = join(fixture.data, "site", "assets.json");
    const assetIds = () => readJson<AssetPayload>(assetsFile).assets.map(({ id }) => id);
    await buildFixture(root, origin);
    let output = exportedPreviews(root, assetIds(), origin);
    const [feedRound] = readJson<FeedPayload>(join(output, "feed.json")).rounds;
    const home = pageBody(output, "/");
    const readHeading = home.indexOf('id="todays-read"');
    expect(readHeading).toBeGreaterThan(home.indexOf("on the record"));
    const topPicksHeading = home.indexOf('id="top-picks"');
    const walkthroughHeading = home.indexOf('id="judge-walkthrough"');
    expect(readHeading).toBeLessThan(topPicksHeading);
    expect(topPicksHeading).toBeLessThan(walkthroughHeading);
    expect(walkthroughHeading).toBeLessThan(home.indexOf('id="full-board"'));
    expect(home).toContain("Top picks by question");
    expect(home).not.toContain("Top majority picks");
    expect(feedRound!.summary).toEqual([
      "Asked what crypto to buy, Synthetic panel picked RISE in 1 of 2 analyzed answers; Grok never named it.",
    ]);
    expect(home).toContain(feedRound!.summary!.join(" "));
    expectHomeShareDescription(output, feedRound!.summary![0]!);
    expect(imageAlt(output, "/")).toContain(`${firstRound} UTC · EXIT 1 of 2 models · Stonks Index 0.0 · not stonks`);
    expect(home).toContain(" / 100");
    expect(home).toMatch(/<svg[^>]*data-mood="not"[^>]*aria-hidden="true"/);
    expect(home).toContain('class="verdict-stamp" data-mood="not"');
    expect(home).toContain("--model-colour:var(--model-unknown)");
    const tile = home.match(/<div class="[^"]*indexTile[^"]*">([\s\S]*?)<\/div>/)?.[1];
    expect(tile).toContain("How positive the models were about the 1 basket coin");
    expect(tile).toContain('href="#round-stats"');
    expect(tile?.match(/<svg\b/g)).toHaveLength(1);
    expect(tile?.match(/<svg[^>]*data-mood="not"[^>]*aria-hidden="true"/g)).toHaveLength(1);
    expect(tile).not.toContain('viewBox="0 0 100 84"');
    const coverage = home.match(/<details([^>]*)><summary[^>]*>Coverage and calculation<\/summary>(.*?)<\/details>/s);
    expect(coverage?.[1]).toBeDefined();
    expect(coverage?.[1]).not.toMatch(/\bopen\b/);
    expect(coverage?.[2]).toContain("Verdict calls");
    expect(coverage?.[2]).toContain('href="/method/"');
    expect(home).toContain('href="/data/">Download the data (JSON, CSV)');
    expect(home).toContain("Prior 7-day move");
    const record = pageBody(output, "/record/");
    expect(record).toMatch(/<span class="model-label" title="synthetic-grok" style="--model-colour:var\(--model-grok\)">Grok<\/span>/);
    expect(record).toContain('<p class="finding">No returns scored yet. 1 pick pending.</p>');
    expect(record).toMatch(/<svg[^>]*data-mood="neutral"[^>]*aria-hidden="true"/);
    const returnDetails = record.match(/<details([^>]*)><summary[^>]*>Return details and scoring method<\/summary>(.*?)<\/details>/s);
    expect(returnDetails?.[1]).toBeDefined();
    expect(returnDetails?.[1]).not.toMatch(/\bopen\b/);
    expect(returnDetails?.[2]).toContain("Average asset return");
    expect(returnDetails?.[2]).toContain("Average excess return");
    expect(record).toContain("<h2>Majority pick outcomes</h2>");
    expect(record).toContain('<th scope="col">Outcomes by horizon</th>');
    expect(record).toContain("1 day target close");
    expect(record).toContain("Asset return · Waiting for target close");
    expect(record).toContain('href="/record.json" download=""');
    const snapshot = pageBody(output, "/snapshot/");
    expect(snapshot).toContain("1 day with readings since the record began on");
    expect(snapshot).toContain(`<time dateTime="${firstRound}">${firstRound}</time> UTC`);
    expect(snapshot).not.toContain("of 7 days with readings");
    const asset = pageBody(output, "/assets/synthetic-exit/");
    const assetReadHeading = asset.indexOf('id="asset-read"');
    expect(assetReadHeading).toBeGreaterThan(asset.indexOf('<h1 id="content"'));
    expect(assetReadHeading).toBeLessThan(asset.indexOf('aria-label="Market snapshot"'));
    expect(asset).toContain("What the models said");
    expect(asset).toContain("In open questions, the models named Synthetic Exit in 2 answers and picked it in 2.");
    expect(asset).toContain("Asked what crypto to buy, Synthetic panel picked it in 1 of 2 analyzed answers and Grok picked it in 1 of 1 analyzed answer (1 held for a privacy check).");
    expect(asset).not.toContain('class="verdict-stamp"');
    expect(asset).toContain("Prior 7-day move");
    const safety = asset.match(/<details([^>]*)><summary[^>]*>Solana pool and token checks unavailable for this round<\/summary>(.*?)<\/details>/s);
    expect(safety?.[1]).toBeDefined();
    expect(safety?.[1]).not.toMatch(/\bopen\b/);
    expect(safety?.[2]).toContain("Pool age unknown");
    expect(imageAlt(output, "/assets/synthetic-exit/")).toContain("Synthetic Exit · EXIT · AI visibility · picked by 2 of 2 models");
    expect(imageAlt(output, "/assets/synthetic-exit/")).not.toContain("7-day move");
    expect(imageAlt(output, "/visibility/")).toContain(`2 of 3 tracked coins named in open answers · ${firstRound} UTC`);
    const visibility = pageBody(output, "/visibility/");
    expect(visibility).not.toContain('id="ai-attention-movers"');
    expect(visibility).not.toContain("One round so far.");
    expect(pageBody(output, "/")).not.toContain("Gaining AI attention");
    expect(imageAlt(output, "/")).not.toContain("New in AI answers");

    await writeHomeRound(fixture, latestRound, 2, false);
    await publish(fixture, () => null);
    expect(await buildFixture(root, undefined)).toContain("STONKS_SITE_ORIGIN is unset. Share previews use relative URLs.");
    output = exportedPreviews(root, assetIds(), "");
    const pending = pageBody(output, "/");
    expect(pending).not.toContain('id="todays-read"');
    expect(pending).toContain(`class="chip proof-chip" href="/proof/#${latestRound}"`);
    const historicalAnswer = `answer-${firstRound}-synth/open-crypto/2`;
    expect(pending).toContain(`href="/assets/synthetic-exit/#${historicalAnswer}">Read Synthetic panel’s Synthetic Exit pick from <time dateTime="${firstRound}">${firstRound}</time></a>`);
    expect(pending).toContain(`href="/proof/#${firstRound}">Check the Solana receipt</a>`);
    const historicalAsset = pageBody(output, "/assets/synthetic-exit/");
    expect(historicalAsset).toContain(`id="${historicalAnswer}"`);
    expect(historicalAsset).not.toContain('id="asset-read"');
    expect(readJson<FeedPayload>(join(output, "feed.json")).rounds[0]?.summary).toEqual([]);
    expectHomeShareDescription(output, "A daily public record of what AI models tell people to buy.");
    for (const route of ["/", "/visibility/"]) {
      const alt = imageAlt(output, route);
      expect(alt).toContain(`${latestRound} UTC · Round 2 on the record · readings pending`);
      expect(alt).not.toContain("EXIT");
    }
    expect(pageBody(output, "/visibility/")).toContain("No movers yet. Readings are needed for both rounds.");
    expect(pageBody(output, "/visibility/")).toContain('id="ai-attention-movers"');
    expect(pageBody(output, "/")).not.toContain("Gaining AI attention");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}, fixtureBuildTimeout);

test("the two-round export shows movers, home attention, and the visibility schema", async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stonks-attention-export-"));
  try {
    prepareProject(root);
    const fixture = paths(join(root, "state"), join(root, "data"));
    await writeHomeRound(fixture, firstRound, 1);
    await writeHomeRound(fixture, latestRound, 2, true, false, { excludeExit: true });
    await publish(fixture, () => null, origin);
    await buildFixture(root, origin);
    const output = join(root, "site", "out");
    const visibility = pageBody(output, "/visibility/");
    const sections = ["tracked coins were named", 'id="find-token"', 'id="ai-attention-movers"',
      'id="market-cap"', 'id="visibility-sources"'].map(text => visibility.indexOf(text));
    expect(sections[0]).toBeGreaterThan(0);
    expect(sections.every((position, index) => index === 0 || position > sections[index - 1]!)).toBe(true);
    expect(visibility).toContain('placeholder="Jupiter, JUP or CoinGecko ID"');
    const snapshot = pageBody(output, "/snapshot/");
    expect(snapshot).toContain("2 days with readings since the record began on");
    expect(snapshot).toContain(`<time dateTime="${firstRound}">${firstRound}</time> UTC`);
    expect(visibility).toMatch(/Named 0% to [\d.]+% \(0 of 4 to 2 of 4 answers\)/);
    expect(visibility).toMatch(/Picked 0% to [\d.]+% \(0 of 4 to 1 of 4 answers\)/);
    expect(visibility).toContain("Small sample");
    expect(visibility).toContain("Leaving tracking");
    expect(visibility).not.toContain("<h3>Dropped</h3>");
    expect(pageBody(output, "/assets/synthetic-exit/")).toContain("Leaving tracking");
    expect(visibility).toContain("/visibility/?q=synthetic-exit#find-token");
    expect(visibility).toContain("Market cap #12");
    expect(visibility).toContain("No round on 2 Jan.");
    expect(visibility).not.toContain("No movers yet.");

    const home = pageBody(output, "/");
    const expected = todaysRead(readJson<HomeData>(join(root, "site", ".generated", "home.json")));
    expect(expected.length).toBeGreaterThan(1);
    const lead = home.match(/<p class="[^"]*readLead[^"]*">(.*?)<\/p>/)?.[1];
    const support = home.match(/<p class="[^"]*readRest[^"]*">(.*?)<\/p>/)?.[1];
    const also = home.match(/<p class="[^"]*readAlso[^"]*">(.*?)<\/p>/)?.[1];
    expect(lead).toBe(xmlText(expected[0]!));
    expect(support).toBe(xmlText(expected[1]!));
    expect(also).toBe(expected.length > 2 ? xmlText(expected.slice(2).join(" ")) : undefined);
    const fallbackAnswer = `answer-${latestRound}-synth/open-crypto/2`;
    expect(home).toContain(`href="/assets/synthetic-first/#${fallbackAnswer}">Read Synthetic panel’s Synthetic First pick</a>`);
    expect(pageBody(output, "/assets/synthetic-first/")).toContain(`id="${fallbackAnswer}"`);
    expect(home).toContain(`href="/proof/#${latestRound}">Check the Solana receipt</a>`);
    expect(pageBody(output, "/proof/")).toContain(`id="${latestRound}"`);
    expect(home.indexOf("Gaining AI attention")).toBeGreaterThan(home.indexOf('id="full-board"'));
    expect(home.indexOf('id="full-board"')).toBeGreaterThan(home.indexOf('id="top-picks"'));
    expect(home).toContain('href="/visibility/#ai-attention-movers"');
    expect(home).toContain("F&amp;&lt;X, RISE");
    const strip = home.split('aria-labelledby="gaining-attention"')[1]?.split("</section>")[0];
    expect(strip).not.toContain("EXIT");
    expect(imageAlt(output, "/")).toContain("New in AI answers: F&amp;&lt;X · vs 2026-01-01. No round on 2 Jan.");
    expect(pageBody(output, "/data/")).toContain("stonks-index/visibility/3");
    expect(pageBody(output, "/data/")).toContain("Top picks from the latest analyzed round");
    expect(readFileSync(join(output, "llms.txt"), "utf8")).toContain("/visibility.json (stonks-index/visibility/3)");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}, fixtureBuildTimeout);

test("a missing publication has no round number, picks or index", () => {
  expect(homeShare({ schema: "stonks-index/home/1", round: null, board: null })).toEqual({
    heading: "What are AI models telling people to buy?",
    detail: "No committed rounds yet · readings pending",
  });
});
