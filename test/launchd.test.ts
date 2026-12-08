import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const launcher = join(import.meta.dir, "../scripts/launchd/collect-launchd.zsh");

function git(cwd: string, ...args: string[]): string {
  const result = Bun.spawnSync(["/usr/bin/git", "-c", "user.name=Fixture", "-c", "user.email=fixture", ...args],
    { cwd, env: { HOME: cwd, PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1" } });
  if (result.exitCode !== 0) throw new Error(`git ${args[0]} failed`);
  return result.stdout.toString().trim();
}

test("launchd resolves Node, skips generated site files, and syncs rounds without release prerequisites", () => {
  const scratch = mkdtempSync(join(realpathSync(tmpdir()), "stonks-launchd-"));
  try {
    const home = join(scratch, "home");
    const project = join(scratch, "project");
    const runtime = join(scratch, "runtime");
    const bin = join(scratch, "resolved Node", "bin");
    const override = join(scratch, "override", "bin");
    const systemPath = "/usr/bin:/bin";
    for (const dir of [join(home, ".local/bin"), bin, override, ...["data", "scripts/launchd", "node_modules", "site", "design/fonts"]
      .map(dir => join(project, dir))]) mkdirSync(dir, { recursive: true });
    for (const dir of [bin, override]) {
      for (const executable of ["node", "npx"]) writeFileSync(join(dir, executable), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    }
    symlinkSync(join(bin, "node"), join(home, ".local/bin/node"));
    copyFileSync(join(import.meta.dir, "../scripts/launchd/node-bin.zsh"), join(project, "scripts/launchd/node-bin.zsh"));
    writeFileSync(join(project, "package.json"), "{}");
    writeFileSync(join(project, "site/next.config.ts"), "fixture site");
    writeFileSync(join(project, "design/fonts/fixture.woff2"), "fixture font");
    const generated = ["site/out", "site/public/proof-files", "site/public/badges", "site/public/daily-cards",
      "site/public/token-details", "site/public/answer-text"];
    for (const dir of generated) mkdirSync(join(project, dir), { recursive: true });
    writeFileSync(join(project, "site/public/home.json"), "fixture generated home");
    writeFileSync(join(project, "scripts/collect-mini.sh"), `
if [ "${"$"}{STONKS_RELEASE_SITE_UNAVAILABLE:-0}" = 0 ]; then
  [ -f site/next.config.ts ] && [ -f design/fonts/fixture.woff2 ] || exit 9
  for generated in ${generated.join(" ")} site/public/home.json; do
    [ ! -e "$generated" ] || exit 8
  done
fi
printf '%s\\n%s\\n%s\\n' "$PATH" "$STONKS_RELEASE_SOURCE" "${"$"}{STONKS_RELEASE_SITE_UNAVAILABLE:-0}" > "$STONKS_DATA_DIR/receipt.txt"
`);
    git(project, "init", "-q");
    git(project, "add", "-A");
    git(project, "commit", "-q", "-m", "fixture");
    for (const [path, chosen, expected, missingSite] of [
      [systemPath, undefined, bin, false], [`${override}:${systemPath}`, undefined, override, false],
      [systemPath, override, override, false], [systemPath, join(scratch, "missing"), undefined, false],
      [systemPath, override, override, true],
    ] as const) {
      if (missingSite) rmSync(join(project, "site"), { recursive: true });
      const result = Bun.spawnSync(["/bin/zsh", "-f", launcher, project, runtime], {
        env: { HOME: home, PATH: path, STONKS_NODE_BIN: chosen },
      });
      expect(result.exitCode).toBe(0);
      expect(result.stderr.toString()).toBe(missingSite ?
        "Stonks: frontend sync failed. Collection will continue and release will fail preflight.\n" : expected ? "" :
        "Stonks: node and npx were not found in the same Node bin directory. Set STONKS_NODE_BIN for release.\n");
      expect(readFileSync(join(project, "data/receipt.txt"), "utf8"))
        .toBe(`${expected ? `${expected}:` : ""}${path}\n${join(runtime, "history.git")}\n${Number(missingSite)}\n`);
    }
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("launchd raises the open-file soft limit and names the account before the output sync", () => {
  const scratch = mkdtempSync(join(realpathSync(tmpdir()), "stonks-launchd-"));
  try {
    const project = join(scratch, "project");
    for (const dir of ["data", "scripts/launchd", "node_modules"]) mkdirSync(join(project, dir), { recursive: true });
    copyFileSync(join(import.meta.dir, "../scripts/launchd/node-bin.zsh"), join(project, "scripts/launchd/node-bin.zsh"));
    writeFileSync(join(project, "package.json"), "{}");
    writeFileSync(join(project, "scripts/collect-mini.sh"),
      'ulimit -n > "$STONKS_DATA_DIR/limit.txt"\nprintf %s "$USER" > "$STONKS_DATA_DIR/user.txt"\n');
    // Start from launchd's default soft limit.
    const result = Bun.spawnSync(["/bin/zsh", "-fc", 'ulimit -n 256 && exec /bin/zsh -f "$0" "$1" "$2"', launcher, project,
      join(scratch, "runtime")], { env: { HOME: join(scratch, "home"), PATH: "/usr/bin:/bin" } });
    expect(result.exitCode).toBe(0);
    expect(Number(readFileSync(join(project, "data/limit.txt"), "utf8"))).toBeGreaterThanOrEqual(4096);
    // launchd sets no USER; the launcher names the account so Bun's userInfo() does not read "unknown".
    const account = Bun.spawnSync(["/usr/bin/id", "-un"]).stdout.toString().trim();
    expect(readFileSync(join(project, "data/user.txt"), "utf8")).toBe(account);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("launchd scans a current history mirror on the internal disk, else the project in place", () => {
  const scratch = mkdtempSync(join(realpathSync(tmpdir()), "stonks-launchd-"));
  try {
    const project = join(scratch, "project");
    const runtime = join(scratch, "runtime");
    const mirror = join(runtime, "history.git");
    for (const dir of ["data", "scripts/launchd", "node_modules"]) mkdirSync(join(project, dir), { recursive: true });
    copyFileSync(join(import.meta.dir, "../scripts/launchd/node-bin.zsh"), join(project, "scripts/launchd/node-bin.zsh"));
    writeFileSync(join(project, "package.json"), "{}");
    writeFileSync(join(project, "scripts/collect-mini.sh"), 'printf %s "$STONKS_RELEASE_SOURCE" > "$STONKS_DATA_DIR/source.txt"\n');
    const warning = "Stonks: history mirror failed. The release will scan the project history in place.\n";
    const run = () => {
      const result = Bun.spawnSync(["/bin/zsh", "-f", launcher, project, runtime],
        { env: { HOME: join(scratch, "home"), PATH: "/usr/bin:/bin" } });
      expect(result.exitCode).toBe(0);
      return { stderr: result.stderr.toString(), source: readFileSync(join(project, "data/source.txt"), "utf8") };
    };
    // No history to mirror: collection still runs and the release keeps the project as its source.
    expect(run()).toMatchObject({ stderr: expect.stringContaining(warning), source: project });
    git(project, "init", "-q");
    for (const message of ["first", "second"]) {
      writeFileSync(join(project, "package.json"), JSON.stringify({ message }));
      git(project, "add", "-A");
      git(project, "commit", "-q", "-m", message);
      const { stderr, source } = run();
      expect(stderr).not.toContain(warning);
      expect(source).toBe(mirror);
      expect(git(mirror, "rev-parse", "HEAD")).toBe(git(project, "rev-parse", "HEAD"));
    }
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});
