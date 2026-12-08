import { afterAll, beforeAll, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const inertMarker = ["STONKS", "SECRET", "SCAN", "TEST", "MARKER", "INERT"].join("_");
const scanScript = resolve("scripts/secret-scan.ts");
const fixtureRoot = realpathSync(tmpdir());
let bundleRepo: string;

beforeAll(() => {
  // The bundle cases need a clean history of their own. The staged and history case below exercises both gates.
  bundleRepo = mkdtempSync(join(fixtureRoot, "stonks-release-bundle-"));
  const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: bundleRepo, stderr: "pipe" });
  expect(git("init", "--quiet").exitCode).toBe(0);
  expect(git("-c", "user.name=Inert Test", "-c", "user.email=noreply@example.invalid",
    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null",
    "commit", "--allow-empty", "--quiet", "-m", "Bundle scan baseline").exitCode).toBe(0);
});

afterAll(() => rmSync(bundleRepo, { recursive: true, force: true }));

const scanBundle = (output: string) => Bun.spawnSync([process.execPath, scanScript, "release", output], {
  cwd: bundleRepo, stderr: "pipe",
});

test.each([
  ["assets/method-events/fixture.json", { fixture: "directory-only" }, "private-diagnostic-path"],
  ["plain.json", { date: "2099-01-02", tool: "gpt", code: "sign-in-release-blocked" }, "private-diagnostic-schema"],
  ["plain.json", { schema: "stonks-index/market/1", roundId: "2099-01-02" }, "private-diagnostic-schema"],
  ["plain.json", { schema: "stonks-index/onchain-coverage/2" }, "private-diagnostic-schema"],
] as const)("release scanner rejects private diagnostics at %s", (fixture, contents, rule) => {
  const output = mkdtempSync(join(fixtureRoot, "stonks-diagnostic-export-"));
  try {
    const file = join(output, fixture);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(contents));
    const result = scanBundle(output);
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain(rule);
    expect(result.stderr.toString()).not.toContain(fixture);
  } finally { rmSync(output, { recursive: true, force: true }); }
});

test("release scanner ignores home and Users segments inside web URL paths", () => {
  const output = mkdtempSync(join(fixtureRoot, "stonks-url-export-"));
  try {
    writeFileSync(join(output, "answers.json"), JSON.stringify({ sources: [
      "https://www.businesswire.com/news/home/20251212210849/en/Example-Release",
      "http://example.com/Users/someone/page",
    ] }));
    expect(scanBundle(output).exitCode).toBe(0);
  } finally { rmSync(output, { recursive: true, force: true }); }
});

// Built at run time so this file passes the staged scan it tests.
const homePath = (...segments: string[]) => ["", ...segments, ""].join("/");
test.each([
  homePath("Users", "claude", "project"),
  homePath("var", "home", "alice", "project"),
  homePath("Volumes", "Disk", "Users", "claude", "project"),
  "file://" + homePath("Users", "claude", "project"),
  "see https://example.com/a " + homePath("Users", "claude", "project"),
  "see https://example.com/a\n" + homePath("home", "alice", "project"),
] as const)("release scanner still rejects the machine path in %s", text => {
  const output = mkdtempSync(join(fixtureRoot, "stonks-home-path-export-"));
  try {
    writeFileSync(join(output, "notes.json"), JSON.stringify({ text }));
    const result = scanBundle(output);
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("(machine-home-path)");
  } finally { rmSync(output, { recursive: true, force: true }); }
});

for (const kind of ["pilot raw path", "private replay schema"] as const) {
  test(`release command rejects ${kind} without printing bytes or paths`, () => {
    const output = mkdtempSync(join(fixtureRoot, "stonks-private-export-test-"));
    const raw = "SYNTHETIC PRIVATE ANSWER FOR THE EXPORT TEST";
    const encoded = Buffer.from(raw).toString("base64");
    const fixture = kind === "pilot raw path" ? "research/pilot/raw/claude/open-crypto.1.txt" : "rounds/rehearsal-2026-12-02.answers.json";
    try {
      const path = join(output, fixture);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, kind === "pilot raw path" ? raw : JSON.stringify({
        schema: "stonks-index/private-pilot/1",
        answers: [{ member: "claude", question: "open-crypto", sample: 1, rawBase64: encoded }],
      }));
      const release = scanBundle(output);
      const logs = release.stdout.toString() + release.stderr.toString();
      expect(release.exitCode).toBe(1);
      expect(logs).toContain("Secret scan blocked content");
      for (const value of [raw, encoded, fixture]) expect(logs).not.toContain(value);
      if (kind === "pilot raw path") {
        const subtree = join(output, "research", "pilot", "raw");
        const direct = scanBundle(subtree);
        expect(direct.exitCode).toBe(1);
        expect(direct.stderr.toString()).toContain("private-path");
        expect(direct.stderr.toString()).not.toContain(subtree);
      }
    } finally {
      rmSync(output, { recursive: true, force: true });
    }
  });
}

for (const fixture of ["assets/pilot.json", "design/mockup.html"]) {
  test(`release command rejects the original pilot data in ${fixture}`, () => {
    const output = mkdtempSync(join(fixtureRoot, "stonks-private-export-test-"));
    const raw = "SYNTHETIC PRIVATE FIRST LINE FOR THE EXPORT TEST";
    const rawFile = "research/pilot/raw/synthetic/open-crypto.1.txt";
    const pilot = JSON.stringify({
      meta: { round_id: "pilot-" + "2026-12-02" },
      questions: [{ id: "open-crypto" }],
      answers: [{ member: "synthetic", question: "open-crypto", sample: 1, file: rawFile, first_line: raw }],
      assets: {}, measures: {},
    });
    const path = join(output, fixture);
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, fixture.endsWith(".json") ? pilot
        : readFileSync("design/mock.template.html", "utf8").replace("@@PILOT_JSON@@", () => pilot));
      const release = scanBundle(output);
      const logs = release.stdout.toString() + release.stderr.toString();
      expect(release.exitCode).toBe(1);
      expect(logs).toContain("(private-pilot-round)");
      for (const value of [output, fixture, raw, rawFile]) expect(logs).not.toContain(value);
    } finally {
      rmSync(output, { recursive: true, force: true });
    }
  });
}

for (const field of ["access_token", "refresh_token", "id_token"]) {
  test(`release command rejects an OAuth response with a populated ${field}`, () => {
    const output = mkdtempSync(join(fixtureRoot, "stonks-oauth-export-test-"));
    const inert = "blinded-fixture-value";
    const fixture = "response.json";
    try {
      writeFileSync(join(output, fixture), JSON.stringify({ token_type: "Bearer", expires_in: 3600, [field]: inert }));
      const release = scanBundle(output);
      const logs = release.stdout.toString() + release.stderr.toString();
      expect(release.exitCode).toBe(1);
      expect(logs).toContain("(oauth-token)");
      for (const value of [output, fixture, inert]) expect(logs).not.toContain(value);
    } finally {
      rmSync(output, { recursive: true, force: true });
    }
  });
}

test("staged hook and independent history and browser scans fail on an inert marker", () => {
  const fixture = mkdtempSync(join(fixtureRoot, "stonks-secret-scan-synthetic-"));
  const output = join(fixture, "browser-output");
  const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: fixture, stderr: "pipe" });
  const cleanGit = (...args: string[]) => expect(git(...args).exitCode).toBe(0);
  const release = () => Bun.spawnSync([process.execPath, "scripts/secret-scan.ts", "release", output], { cwd: fixture, stderr: "pipe" });
  const addExample = (content: string) => {
    writeFileSync(join(fixture, ".env.example"), content);
    cleanGit("add", ".env.example");
  };
  try {
    mkdirSync(join(fixture, "scripts"));
    mkdirSync(join(fixture, ".githooks"));
    mkdirSync(output);
    copyFileSync("scripts/secret-scan.ts", join(fixture, "scripts", "secret-scan.ts"));
    copyFileSync("scripts/secret-scan-reviewed.json", join(fixture, "scripts", "secret-scan-reviewed.json"));
    copyFileSync(".githooks/pre-commit", join(fixture, ".githooks", "pre-commit"));
    cleanGit("init", "--quiet");
    cleanGit("config", "user.name", "Inert Test");
    cleanGit("config", "user.email", "noreply@example.invalid");
    cleanGit("config", "commit.gpgsign", "false");
    cleanGit("config", "core.hooksPath", ".githooks");

    addExample("API_KEY=\n");
    writeFileSync(join(output, "example.js"), "export const example = 'synthetic';\n");
    const baseline = git("commit", "-m", "Placeholder-only baseline");
    expect(baseline.exitCode).toBe(0);
    expect(baseline.stderr.toString() + baseline.stdout.toString()).toContain("Secret scan passed (staged)");
    expect(release().exitCode).toBe(0);

    addExample("API_KEY=" + inertMarker + "\n");
    const blockedCommit = git("commit", "-m", "Should be blocked");
    expect(blockedCommit.exitCode).toBe(1);
    expect(blockedCommit.stderr.toString()).toContain("test-marker");
    expect(blockedCommit.stderr.toString()).not.toContain(inertMarker);
    cleanGit("restore", "--source=HEAD", "--staged", "--worktree", ".env.example");

    writeFileSync(join(output, "example.js"), inertMarker);
    const blockedBundle = release();
    expect(blockedBundle.exitCode).toBe(1);
    expect(blockedBundle.stderr.toString()).toContain("test-marker");
    expect(blockedBundle.stderr.toString()).not.toContain(inertMarker);
    writeFileSync(join(output, "example.js"), "export const example = 'synthetic';\n");
    expect(release().exitCode).toBe(0);

    // Bypass only in the temporary repo to exercise the independent history gate.
    addExample("API_KEY=" + inertMarker + "\n");
    cleanGit("commit", "--no-verify", "-m", "Inert marker to test historical scan");
    addExample("API_KEY=\n");
    cleanGit("commit", "-m", "Restore placeholder");
    const blockedHistory = release();
    expect(blockedHistory.exitCode).toBe(1);
    expect(blockedHistory.stderr.toString()).toContain("test-marker");
    expect(blockedHistory.stderr.toString()).not.toContain(inertMarker);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test("reviewed blobs are exempt only in history and only at the exact object ID", () => {
  const fixture = mkdtempSync(join(fixtureRoot, "stonks-reviewed-history-"));
  const script = join(fixture, "scripts", "secret-scan.ts");
  const path = "inert.txt";
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(["git", ...args], { cwd: fixture, stderr: "pipe" });
    expect(result.exitCode).toBe(0);
    return result.stdout.toString().trim();
  };
  const scan = (mode: string, ...args: string[]) =>
    Bun.spawnSync([process.execPath, script, mode, ...args], { cwd: fixture, stderr: "pipe" });
  const commit = () =>
    git("-c", "user.name=Inert Test", "-c", "user.email=noreply@example.invalid",
      "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "commit", "-qm", "Synthetic scan fixture");
  try {
    mkdirSync(dirname(script));
    copyFileSync(scanScript, script);
    mkdirSync(join(fixture, "out"));
    writeFileSync(join(fixture, "out", "index.txt"), "clean");
    git("init", "--quiet");
    writeFileSync(join(fixture, path), inertMarker);
    git("add", path);
    commit();
    const oid = git("rev-parse", "HEAD:" + path);
    writeFileSync(join(dirname(script), "secret-scan-reviewed.json"), JSON.stringify({
      [oid]: { path, reason: "Synthetic marker for the review test" },
    }));

    expect(scan("release", "out").exitCode).toBe(0);
    writeFileSync(join(fixture, "out", path), inertMarker);
    const blockedBundle = scan("release", "out");
    expect(blockedBundle.exitCode).toBe(1);
    expect(blockedBundle.stderr.toString()).toContain("test-marker");

    git("mv", path, "renamed.txt");
    expect(scan("staged").exitCode).toBe(1);
    commit();
    expect(scan("release", "--history-only").exitCode).toBe(0);

    writeFileSync(join(fixture, "renamed.txt"), inertMarker + "\n");
    git("add", "renamed.txt");
    commit();
    const blockedHistory = scan("release", "--history-only");
    expect(blockedHistory.exitCode).toBe(1);
    expect(blockedHistory.stderr.toString()).toContain("test-marker");
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
