import { afterEach, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { releasePorts } from "../scripts/release";
import { runRelease } from "../src/release";
import type { ReleasePorts } from "../src/release";
import { withWriterLock, writeJson } from "../src/storage";
import { candidateId, previousId, projectId, releaseServer } from "./fixtures/release-server";

const roundId = "2099-01-03";
const origin = "https://site.example.invalid";
const fixtures: string[] = [];
afterEach(() => { for (const dir of fixtures.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixture(options?: Parameters<typeof releaseServer>[0]) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "stonks-release-fixture-"));
  fixtures.push(dir);
  const root = join(dir, "checkout");
  const home = join(dir, "home");
  const state = join(home, ".local/state/stonks-index");
  const deploy = join(home, ".local/share/stonks-index/deploy");
  const output = join(root, "stub-build");
  const required = ["home.json", "record.json", "feed.json",
    `proof-files/proofs/${roundId}.json`, `proof-files/rounds/${roundId}.answers.json`];
  const env: Record<string, string | undefined> = { PATH: "/usr/bin:/bin", STONKS_SITE_ORIGIN: origin };
  const write = (file: string, value: string) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, value);
  };
  for (const path of ["site/app", "site/fonts", "site/lib", "site/scripts", "design/fonts", "src"]) mkdirSync(join(root, path), { recursive: true });
  for (const file of ["tsconfig.json", "site/tsconfig.json", "site/next.config.ts", "site/public/vercel.json",
    "site/public/demo/stonks-index-demo.mp4"]) write(join(root, file), "fixture");
  for (const file of [...required, "proof/index.html", "record/index.html", "visibility/index.html", "llms.txt", "_next/static/chunks/fixture.js",
    "vercel.json", "demo/stonks-index-demo.mp4"]) write(join(output, file), "fixture");
  write(join(output, "index.html"), '<script src="/_next/static/chunks/fixture.js"></script>');
  write(join(deploy, ".vercel/project.json"), JSON.stringify({ projectId }));
  writeJson(join(state, "privacy-markers.json"), []);
  write(join(deploy, "old.html"), "previous local export");
  const logs: string[] = [];
  const sleeps: number[] = [];
  const server = releaseServer(options);
  const ports: ReleasePorts = { ...releasePorts,
    snapshot: data => ({ data, roundId, origin, files: required, validate() {}, async verify() {} }),
    async run(command) {
      if (command.args[1] === "run") cpSync(output, join(command.env.STONKS_BUILD_SITE_DIR!, "out"), { recursive: true });
      return command.args[1] === "-y" ? server.run(command) : "";
    },
    which: () => "/fixture-bin/npx",
    fetchHash: server.fetchHash,
    async sleep(ms) { sleeps.push(ms); },
    now: () => new Date("2099-01-03T15:00:00Z"),
    log: line => logs.push(line),
  };
  const run = (overrides?: Partial<ReleasePorts>, scheduled = false) =>
    runRelease({ root, home, bun: process.execPath, env, scheduled }, { ...ports, ...overrides });
  const operations = (type: string) => server.commands.filter(args => args[0] === type);
  return { dir, root, state, deploy, output, env, logs, sleeps, server, ports, run, write, operations };
}

test("release scans source history, then confirms the candidate tree before changing the alias", async () => {
  const f = fixture({ delayReady: true });
  const source = join(f.dir, "source");
  f.env.STONKS_RELEASE_SOURCE = source;
  expect(await f.run({ async run(command) {
    if (command.args[1] === join(f.root, "scripts/secret-scan.ts")) {
      expect(command.cwd).toBe(source);
      expect(command.args.slice(2)).toEqual(["release", "--history-only"]);
      return "";
    }
    expect(command.args[1]).not.toBe("scripts/secret-scan.ts");
    return f.ports.run(command);
  } })).toBe(true);
  expect(f.operations("deploy")).toEqual([["deploy", "--prod", "--skip-domain", "--yes", "--format", "json"]]);
  const tree = f.server.commands.findIndex(args => args[1]?.includes("/files"));
  expect(tree).toBeGreaterThan(0);
  expect(f.server.commands.findIndex(args => args[0] === "promote")).toBeGreaterThan(tree);
  expect(f.sleeps).toEqual([5_000]);
  expect(f.server.alias()).toBe(candidateId);
  expect(readFileSync(join(f.deploy, "old.html"), "utf8")).toBe("previous local export");
  expect(existsSync(join(f.deploy, "index.html"))).toBe(false);
});

test.each([false, true])("release fails before locking when the site is missing or its sync failed (%s)", async failedSync => {
  const f = fixture();
  if (failedSync) f.env.STONKS_RELEASE_SITE_UNAVAILABLE = "1";
  else rmSync(join(f.root, "site"), { recursive: true });
  let locked = false;
  expect(await f.run({
    which: () => null,
    async withLock() { locked = true; throw new Error("unexpected lock"); },
  })).toBe(false);
  expect(locked).toBe(false);
  expect(f.logs).toHaveLength(1);
  expect(f.logs[0]).toContain("Missing release prerequisites: node, npx, site/");
});

test("a timeout leaves the candidate unaliased and the next invocation gets a fresh attempt", async () => {
  const f = fixture({ timeout: true });
  expect(await f.run()).toBe(false);
  expect(f.server.commands.map(args => args[0])).toEqual(["deploy"]);
  expect(await f.run()).toBe(false);
  expect(f.server.commands.map(args => args[0])).toEqual(["deploy", "deploy"]);
  expect(f.server.alias()).toBe(previousId);
});

test.each(["unchanged", "served", "rollback"])("interrupted promotion checks for a delayed switch (%s)", async outcome => {
  const f = fixture({ stale: outcome === "rollback" ? "/proof/" : undefined });
  let probes = 0;
  expect(await f.run({
    async run(command) {
      if (command.args[3] === "promote" && command.args[4] === candidateId) throw new Error("fixture interrupted promotion");
      return f.ports.run(command);
    },
    async sleep(ms) {
      f.sleeps.push(ms);
      if (outcome !== "unchanged" && f.sleeps.length === 2) f.server.switchAlias(candidateId);
    },
    async fetchHash(url) { probes++; return f.server.fetchHash(url); },
  })).toBe(outcome === "served");
  if (outcome === "unchanged") {
    expect(probes).toBe(0);
    expect(f.sleeps).toHaveLength(17);
    expect(f.logs.at(-1)).toContain("Production still points to the previous deployment");
  } else {
    expect(probes).toBeGreaterThan(0);
    expect(f.logs.some(line => line.includes("switched to the candidate after the command failed"))).toBe(true);
  }
  expect(f.server.alias()).toBe(outcome === "served" ? candidateId : previousId);
  expect(f.operations("promote")).toEqual(outcome === "rollback" ? [["promote", previousId, "--yes"]] : []);
});

test("an omitted Next asset stops a candidate before promotion", async () => {
  const f = fixture({ omit: "_next/static/chunks/fixture.js" });
  expect(await f.run()).toBe(false);
  expect(f.operations("promote")).toEqual([]);
  expect(f.logs.at(-1)).toContain("candidate files differ");
});

test.each(["/", "/proof/", "/record/", "/visibility/", "/record.json", `/proof-files/proofs/${roundId}.json`,
  `/proof-files/rounds/${roundId}.answers.json`, "/_next/static/chunks/fixture.js"])(
  "production rolls back when the alias fails to serve %s", async stale => {
  const f = fixture({ stale });
  expect(await f.run()).toBe(false);
  expect(f.operations("promote")).toEqual([["promote", candidateId, "--yes"], ["promote", previousId, "--yes"]]);
  expect(f.server.alias()).toBe(previousId);
  expect(f.logs.at(-1)).toContain("Production bytes did not match");
});

test("an intervening production switch prevents rollback", async () => {
  const f = fixture();
  const other = "dpl_FixtureOther";
  expect(await f.run({ async fetchHash() { f.server.switchAlias(other); return null; } })).toBe(false);
  expect(f.operations("promote")).toEqual([["promote", candidateId, "--yes"]]);
  expect(f.server.alias()).toBe(other);
});

test.each(["source", "export", "symlink"])("release rejects unapproved %s inputs before upload", async kind => {
  const f = fixture();
  if (kind === "source") f.write(join(f.root, "site/public/plan.json"), "{}");
  if (kind === "export") f.write(join(f.output, "record/plan.json"), "{}");
  if (kind === "symlink") symlinkSync("record.json", join(f.output, "plan.json"));
  expect(await f.run()).toBe(false);
  expect(f.server.commands).toEqual([]);
  expect(f.logs.at(-1)).toContain(kind === "source" ? "Unexpected static input" :
    kind === "export" ? "unexpected file" : "failed the secret scan");
});

test("manual release refuses the collector window and a different publication origin", async () => {
  const f = fixture();
  expect(await f.run({ now: () => new Date("2099-01-03T13:50:00Z") })).toBe(false);
  expect(f.logs.at(-1)).toContain("13:50 to 14:40 UTC");
  f.env.STONKS_SITE_ORIGIN = "https://elsewhere.example.invalid";
  expect(await f.run()).toBe(false);
  expect(f.logs.at(-1)).toContain(`Publication origin ${origin} differs from release origin https://elsewhere.example.invalid`);
  expect(f.server.commands).toEqual([]);
});

test("scheduled release waits for the real nonblocking release lock", async () => {
  const f = fixture();
  const entered = Promise.withResolvers<void>();
  const retry = Promise.withResolvers<void>();
  const lock = join(f.state, "release-lock");
  const held = withWriterLock(lock, async () => { entered.resolve(); await retry.promise; });
  await entered.promise;
  expect(await f.run({ async sleep(ms) {
    expect(ms).toBe(10_000);
    retry.resolve();
    await held;
  } }, true)).toBe(true);
  expect(f.logs.some(line => line.includes("waiting for the previous release"))).toBe(true);
});

test("the runner terminates a command that exceeds its deadline", async () => {
  const f = fixture();
  await expect(releasePorts.run({ args: ["/bin/sleep", "10"], cwd: f.dir, env: {}, timeoutMs: 200 }))
    .rejects.toThrow("Command timed out after 0.2 seconds");
});
