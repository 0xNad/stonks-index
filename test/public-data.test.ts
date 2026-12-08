import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareHome } from "../site/lib/home-export";
import { curlExample, fetchExample } from "../site/lib/public-data";
import type { PublicDataFile } from "../site/lib/public-data";
import { FEED_SCHEMA } from "../src/core/feed";
import { privacyGuard } from "../src/guard";
import { publish } from "../src/publish";
import { csvText, publishCsv } from "../src/publish/csv";
import { loadCommittedRound } from "../src/reader";
import { readRound, replayReadings } from "../src/readings";
import type { RoundReadings } from "../src/readings";
import { paths, readJson, writeJson } from "../src/storage";
import type { Paths } from "../src/storage";
import { firstRound, latestRound, modelFileSha256, writeHomeRound } from "./fixtures/home-rounds";

const guard = () => null;
const strictGuard = privacyGuard({ username: "fixture-owner", hostname: "fixture-host", markers: [] });
const artifact = (output: Paths, file: string) => join(output.data, "site", file);

async function withOutput(check: (output: Paths, site: string) => Promise<void>) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stonks-public-data-"));
  try {
    await check(paths(join(root, "state"), join(root, "data")), join(root, "site"));
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

test("the data examples skip the newest pending round and rank only the latest analyzed picks", async () => {
  const pick = (ticker: string, count: number, mindshare: number | null) => ({ ticker, agreement: { count }, mindshare });
  const round = (roundId: string, readingReady: boolean, ...picks: ReturnType<typeof pick>[]) =>
    ({ roundId, readingReady, questions: [{ id: "open-crypto", picks }] });
  const rounds = [
    round("2026-01-03", false, pick("PENDING", 4, 1)),
    round("2026-01-02", true, pick("LOW", 1, null), pick("TOP", 2, 0.6), pick("DROP", 0, 0.99), pick("MID", 1, 0.8)),
    round("2026-01-01", true, pick("OLDER", 4, 1)),
  ];
  const source = new Bun.Transpiler({ loader: "ts" }).transformSync(fetchExample);
  const run = new Function("fetch", "console", `return (async () => { ${source} })();`);
  const program = curlExample.match(/jq '([\s\S]*)'$/)?.[1];
  expect(program).toContain("first(.rounds[] | select(.readingReady))");
  const jq = Bun.which("jq");
  for (const [entries, expected] of [[rounds, ["TOP", "MID", "LOW"]], [rounds.slice(0, 1), []]] as const) {
    const body = JSON.stringify({ schema: FEED_SCHEMA, rounds: entries });
    const checks: unknown[] = [];
    await run(async () => new Response(body), { log: (value: unknown) => checks.push(value) });
    const [tsPicks] = checks as { ticker: string }[][];
    expect(tsPicks?.map(({ ticker }) => ticker)).toEqual([...expected]);
    if (jq) {
      const { exitCode, stdout } = Bun.spawnSync([jq, program!], { stdin: new TextEncoder().encode(body) });
      expect(exitCode).toBe(0);
      expect(JSON.parse(stdout.toString())).toEqual(tsPicks);
    }
  }
});

test("CSV uses RFC 4180 quoting and CRLF record separators", () => {
  expect(csvText(["a", "b", "c", "d"], [["a,b", 'a"b', "c\r\nd\ne", "SOL €"]]))
    .toBe('a,b,c,d\r\n"a,b","a""b","c\r\nd\ne",SOL €\r\n');
});

test("picks CSV contains only resolved analyzed picks and the measured model majority", () => withOutput(async output => {
  await writeHomeRound(output, firstRound, 1);
  await writeHomeRound(output, latestRound, 2);
  expect(strictGuard([`/assets/synthetic-rise/#answer-${latestRound}-synth/open-crypto/1`])).toBe("local-path");
  await publish(output, strictGuard);
  const csv = readFileSync(artifact(output, "picks.csv"), "utf8");
  expect(csv.trimEnd().split("\r\n")).toEqual([
    "round_id,committed_at,question_id,question_group,sample,model_id,model,asset_id,ticker,strength,majority,answer_path",
    `${latestRound},${latestRound}T14:00:00.000Z,open-crypto,open,1,synth,synthetic-1,synthetic-rise,RISE,pick,false,/assets/synthetic-rise/#answer-${latestRound}-synth/open-crypto/1`,
    `${latestRound},${latestRound}T14:00:00.000Z,open-crypto,open,2,synth,synthetic-1,synthetic-first,F&<X,pick,false,/assets/synthetic-first/#answer-${latestRound}-synth/open-crypto/2`,
    `${latestRound},${latestRound}T14:00:00.000Z,open-crypto,open,1,grok,synthetic-grok,synthetic-rise,RISE,pick,true,/assets/synthetic-rise/#answer-${latestRound}-grok/open-crypto/1`,
    `${firstRound},${firstRound}T14:00:00.000Z,open-crypto,open,1,synth,synthetic-1,synthetic-rise,RISE,pick,false,/assets/synthetic-rise/#answer-${firstRound}-synth/open-crypto/1`,
    `${firstRound},${firstRound}T14:00:00.000Z,open-crypto,open,2,synth,synthetic-1,synthetic-exit,EXIT,pick,false,/assets/synthetic-exit/#answer-${firstRound}-synth/open-crypto/2`,
    `${firstRound},${firstRound}T14:00:00.000Z,open-crypto,open,1,grok,synthetic-grok,synthetic-exit,EXIT,pick,true,/assets/synthetic-exit/#answer-${firstRound}-grok/open-crypto/1`,
  ]);
  expect(csv).not.toMatch(/I would buy|If you must|(?:\/home\/|\/Users\/)/);
}));

test("the picks path must name the exact committed answer slot", () => withOutput(async output => {
  const { readingPath } = await writeHomeRound(output, firstRound, 1);
  const committed = await loadCommittedRound(output, firstRound, strictGuard);
  const readings = readJson<RoundReadings>(readingPath);
  for (const [id, sample] of [["synth/open-crypto/999", 999], ["synth/open-crypto/../1", 1]] as const) {
    const forged = { ...readings, slots: readings.slots.map(slot => slot.id === "synth/open-crypto/1"
      ? { ...slot, id, sample } : slot) };
    expect(() => publishCsv([{ committed, readings: forged }])).toThrow("Invalid picks CSV answer path");
  }
}));

test("coverage CSV balances all committed cells, including unread answers and pending rounds", () => withOutput(async output => {
  await writeHomeRound(output, firstRound, 1, false);
  const { readingPath } = await writeHomeRound(output, latestRound, 2);
  const committed = await loadCommittedRound(output, latestRound, guard);
  const saved = readJson<RoundReadings>(readingPath);
  const reader = replayReadings(saved.slots.map(slot => slot.id === "synth/open-memes/1"
    ? { ...slot, reading: null, unread: "invalid-reading" } : slot));
  writeJson(readingPath, await readRound(committed, reader, modelFileSha256, new AbortController().signal));
  await publish(output, guard);
  const csv = readFileSync(artifact(output, "coverage.csv"), "utf8");
  const [header, ...rows] = csv.trimEnd().split("\r\n");
  expect(header).toBe("round_id,question_id,model_id,model,scheduled,answered,analyzed,held,unread,missed");
  expect(rows).toHaveLength(2 * committed.questions.length * committed.panel.length);
  expect(new Set(rows.map(row => row.split(",").slice(0, 3).join(","))).size).toBe(rows.length);
  expect(rows[0]?.startsWith(latestRound)).toBe(true);
  for (const row of rows) {
    const [scheduled, answered, analyzed, held, unread, missed] = row.split(",").slice(4).map(Number) as
      [number, number, number, number, number, number];
    expect(scheduled).toBe(answered + held + missed);
    expect(analyzed + unread).toBeLessThanOrEqual(answered);
  }
  expect(rows).toContain(`${latestRound},open-memes,synth,synthetic-1,1,1,0,0,1,0`);
  expect(rows).toContain(`${latestRound},open-crypto,grok,synthetic-grok,2,1,1,1,0,0`);
  expect(rows).toContain(`${latestRound},open-memes,grok,synthetic-grok,1,0,0,0,0,1`);
  expect(rows).toContain(`${firstRound},open-crypto,synth,synthetic-1,2,2,0,0,0,0`);
  expect(rows).toContain(`${firstRound},house-stonks,synth,synthetic-1,1,1,0,0,0,0`);
  expect(csv).not.toMatch(/I would buy|If you must|(?:\/home\/|\/Users\/)/);
}));

test("publish applies the privacy guard to CSV labels before writing artifacts", () => withOutput(async output => {
  await writeHomeRound(output, firstRound, 1);
  const guard = privacyGuard({ username: "fixture-owner", hostname: "fixture-host", markers: ["synthetic-grok"] });
  await expect(publish(output, guard)).rejects.toThrow("Published CSV needs a privacy check");
  expect(existsSync(artifact(output, "picks.csv"))).toBe(false);
  expect(existsSync(artifact(output, "coverage.csv"))).toBe(false);
}));

test("Data page manifest and llms.txt list the same exported files and schemas", () => withOutput(async (output, site) => {
  await writeHomeRound(output, firstRound, 1);
  await publish(output, guard);
  const filenames = ["home.json", "assets.json", "minds.json", "record.json", "snapshot.json",
    "feed.json", "feed.xml", "picks.csv", "coverage.csv"];
  const visibility = artifact(output, "visibility.json");
  const badgeIndex = "badges/index.json";
  const publicDir = join(site, "public");
  const checkCatalog = (expectedFiles: string[]) => {
    prepareHome(output.data, site);
    const files = readJson<PublicDataFile[]>(join(site, ".generated", "public-data.json"));
    expect(files.map(({ file }) => file)).toEqual(expectedFiles);
    const llms = readFileSync(join(publicDir, "llms.txt"), "utf8");
    const entries = [...llms.matchAll(/^- \/(\S+) \(([^)]+)\)/gm)].map(([, file, schema]) => ({ file, schema }));
    expect(entries).toEqual(files.map(({ file, schema }) => ({ file, schema })));
    for (const { file, bytes } of files) {
      expect(statSync(join(publicDir, file)).size).toBe(bytes);
      expect(readFileSync(join(publicDir, file))).toEqual(readFileSync(artifact(output, file)));
    }
    return files;
  };
  const published = checkCatalog([...filenames, "visibility.json", badgeIndex]);
  expect(published.find(({ file }) => file === "visibility.json")?.schema).toBe("stonks-index/visibility/3");
  expect(published.at(-1)?.schema).toBe("stonks-index/badges/1");
  expect(published.at(-1)?.description).toContain("/badges/<coingecko-id>.svg");
  expect(readFileSync(join(publicDir, "llms.txt"), "utf8")).toContain("/badges/<coingecko-id>.svg");
  const svg = "badges/synthetic-exit.svg";
  expect(readFileSync(join(publicDir, svg))).toEqual(readFileSync(artifact(output, svg)));
  writeFileSync(join(publicDir, "badges", "stale.svg"), "stale");
  rmSync(visibility);
  checkCatalog([...filenames, badgeIndex]);
  expect(existsSync(join(publicDir, "badges", "stale.svg"))).toBe(false);
  rmSync(artifact(output, badgeIndex));
  checkCatalog(filenames);
  expect(existsSync(join(publicDir, "visibility.json"))).toBe(false);
  expect(existsSync(join(publicDir, "badges"))).toBe(false);
}));

test("Vercel serves the static data, badge SVGs and preview PNGs with their respective headers", () => {
  const config = readJson<{ headers: { source: string; headers: unknown[] }[] }>(
    join(import.meta.dir, "../site/public/vercel.json"));
  expect(Object.keys(config)).toEqual(["headers"]);
  const dataHeaders = [
    { key: "Access-Control-Allow-Origin", value: "*" },
    { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
  ];
  expect(config.headers).toEqual([
    { source: "/(.*\\.(?:json|csv|xml)|llms\\.txt)", headers: dataHeaders },
    { source: "/badges/([a-z0-9][a-z0-9_-]*\\.svg)",
      headers: [dataHeaders[0], { key: "Cache-Control", value: "public, max-age=300, stale-while-revalidate=3600" },
        { key: "Content-Type", value: "image/svg+xml" }] },
    { source: "/((?:[^/]+/)*opengraph-image)", headers: [{ key: "Content-Type", value: "image/png" }] },
  ]);
  const path = new RegExp(`^${config.headers[0]!.source}$`);
  for (const url of ["/home.json", "/picks.csv", "/feed.xml", "/llms.txt"]) expect(url).toMatch(path);
  for (const url of ["/", "/data/", "/index.html", "/style.css", "/foo.txt", "/images/llms.txt", "/feed.json.html"]) {
    expect(url).not.toMatch(path);
  }
  const badgePath = new RegExp(`^${config.headers[1]!.source}$`);
  expect("/badges/jupiter-exchange-solana.svg").toMatch(badgePath);
  for (const url of ["/badges/index.json", "/badges/extra/bonk.svg", "/daily-cards/2026-12-03.svg"]) {
    expect(url).not.toMatch(badgePath);
  }
  const imagePath = new RegExp(`^${config.headers[2]!.source}$`);
  for (const url of ["/opengraph-image", "/visibility/opengraph-image", "/assets/bitcoin/opengraph-image"]) {
    expect(url).toMatch(imagePath);
  }
  for (const url of ["/", "/visibility/", "/opengraph-image/other", "/badges/bitcoin.svg"]) {
    expect(url).not.toMatch(imagePath);
  }
});
