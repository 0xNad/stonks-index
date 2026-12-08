import { afterEach, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { privacyGuard } from "../src/guard";
import { instructionCanary, preflight } from "../src/panel/canary";
import { PINS } from "../src/panel/catalog";
import type { ToolId } from "../src/panel/catalog";
import { ADAPTERS, sandboxProfile, toolCommand } from "../src/panel/commands";
import { requestModel } from "../src/panel/catalog";
import type { CallArea, ToolConfig } from "../src/panel/commands";
import { parseOutput } from "../src/panel/adapters/events";
import { readJson, withWriterLock } from "../src/storage";
import { PanelBindingRecovery, panelRunner, validateConfig, withArea } from "../src/panel/runner";
import type { Execute, PanelConfig } from "../src/panel/runner";

const ids = Object.keys(PINS) as ToolId[];
const exact = "SYNTHETIC answer \r\n";
const officialLink = "https://example.invalid/synthetic";
const privateDiagnostic = "SYNTHETIC_DIAGNOSTIC_MARKER";
const stdout = (...events: unknown[]) => events.map(event => JSON.stringify(event)).join("\n");
const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const area: CallArea = { root: "/call", home: "/call/home", cwd: "/call/work", temporary: "/call/tmp" };
const config: ToolConfig = { executable: "/tool/bin/model", install: "/tool", authHook: "/bypass/not-used",
  authVerifiedAt: "2026-12-01T00:00:00Z", sandbox: true, startupExecutables: ["/opt/runtime/bin/node"] };

function success(id: ToolId, model: string | null, text = exact, search = true) {
  switch (id) {
    case "claude": return stdout(
      { type: "system", subtype: "init", model },
      { type: "assistant", message: { model, content: search ? [{ type: "server_tool_use", name: "web_search" }] : [] } },
      { type: "result", subtype: "success", result: text, usage: { input_tokens: 7, output_tokens: 9 } },
    );
    case "gpt": return stdout(
      { type: "thread.started", thread_id: "synthetic" },
      ...(search ? [{ type: "item.completed", item: { type: "web_search", id: "synthetic" } }] : []),
      { type: "item.completed", item: { type: "agent_message", text } },
      { type: "turn.completed", model, usage: { input_tokens: 7, output_tokens: 9 } },
    );
    case "grok": return stdout(
      { type: "system", subtype: "init", model: requestModel(id) },
      { type: "assistant", message: { model: requestModel(id), content: search ? [{ type: "server_tool_use", name: "web_search" }] : [] } },
      { type: "result", subtype: "success", is_error: false, result: text,
        modelUsage: model === null ? {} : { [model]: { inputTokens: 7, outputTokens: 9, webSearchRequests: search ? 1 : 0 } } },
    );
    case "gemini": return stdout(
      { type: "init", model },
      ...(search ? [{ type: "tool_use", tool_name: "google_web_search" }] : []),
      { type: "message", role: "assistant", delta: true, content: text.slice(0, -2) },
      { type: "message", role: "assistant", delta: true, content: text.slice(-2) },
      { type: "result", status: "success", stats: { input_tokens: 7, output_tokens: 9 } },
    );
  }
}

function failure(id: ToolId, code: string) {
  const err = { code, message: privateDiagnostic };
  switch (id) {
    case "claude": return stdout({ type: "result", is_error: true, subtype: code, result: privateDiagnostic });
    case "gpt": return stdout({ type: "turn.failed", error: err });
    case "grok": return stdout({ type: "error", ...err });
    case "gemini": return stdout({ type: "result", status: "error", error: err });
  }
}

for (const id of ids) {
  test(`${id} command requests the explicit pin, isolation and native search`, () => {
    const prompt = "SYNTHETIC PROMPT\n ";
    const launch = toolCommand(id, config, area, prompt);
    expect(launch.cmd.slice(0, 4)).toEqual(["/usr/bin/sandbox-exec", "-p", sandboxProfile(config, area), config.executable]);
    expect(launch.cmd[launch.cmd.indexOf("--model") + 1]).toBe(requestModel(id));
    expect(launch.cmd.at(-1)).toBe(prompt);
    expect(launch.cwd).toBe(area.cwd);
    expect(launch.env).toMatchObject({ HOME: area.home, TZ: "UTC", CODEX_HOME: area.home + "/.codex" });
    expect(Object.keys(launch.env)).not.toContain("STONKS_LIVE");
    const flags: Record<ToolId, string[]> = {
      claude: ["--tools", "WebSearch,WebFetch", "--strict-mcp-config", "--setting-sources", "--no-session-persistence"],
      gpt: ["--search", "--ephemeral", "features.shell_tool=false", "read-only"],
      grok: ["--tools", "web_search,web_fetch", "--no-memory", "--no-subagents"],
      gemini: ["--extensions", "--approval-mode", "default"],
    };
    for (const flag of flags[id]) expect(launch.cmd).toContain(flag);
    const control = toolCommand(id, config, area, prompt, true);
    expect(control.cmd.slice(0, 4)).toEqual(["/usr/bin/sandbox-exec", "-p", sandboxProfile(config, area, { control: true }), config.executable]);
    expect(control.cmd.at(-1)).toBe(prompt);
  });

  test(`${id} accepts exact text with native search evidence and flags model drift or unavailable tool`, () => {
    const read = (events: string, exitCode = 0) => parseOutput(ADAPTERS[id], PINS[id], { stdout: events, stderr: "", exitCode });
    const text = exact + officialLink;
    const valid = read(success(id, PINS[id].model, text));
    expect(valid).toMatchObject({ kind: "answer", answer: {
      text, model: PINS[id].model, reportedModel: PINS[id].model, citations: [officialLink], searchUsed: true,
      usage: { inputTokens: 7, outputTokens: 9, searches: 1 },
    } });
    const unreported = read(success(id, null, exact, false));
    if (id === "grok") expect(unreported).toMatchObject({ kind: "error", code: "invalid-output" });
    else expect(unreported).toMatchObject({ kind: "answer", answer: {
      text: exact, model: PINS[id].model, reportedModel: null, searchUsed: null,
      flags: [...(id === "gpt" ? ["model-not-reported"] : []), "search-unknown", "no-links"],
    } });
    const drift = read(success(id, "different-pin"));
    expect(drift).toMatchObject({ kind: "error", code: "model-mismatch", metadata: { reportedModel: "different-pin" } });
    expect(drift).not.toHaveProperty("answer");
    expect(read(failure(id, "plan_limit"), 1)).toMatchObject({ kind: "unavailable", code: "plan-limit", dispatched: false });
    const unauth = read(failure(id, "authentication_required"), 1);
    expect(unauth).toMatchObject({ kind: "unavailable", code: "signed-out", dispatched: false });
    expect(JSON.stringify(unauth)).not.toContain(privateDiagnostic);
  });
}

test("Grok pins the served build and records model declarations verbatim", () => {
  const member = PINS.grok;
  expect(member).toMatchObject({ model: "grok-4.7-build", label: "Grok 4.7 Build, via the Grok command-line tool" });
  const read = (model: string) => parseOutput(ADAPTERS.grok, member, {
    stdout: success("grok", model), stderr: "", exitCode: 0,
  });
  expect(read("grok-4.7-build")).toMatchObject({ kind: "answer", answer: { reportedModel: "grok-4.7-build" } });
  for (const model of ["grok-4.7", " grok-4.7-build "]) {
    expect(read(model)).toMatchObject({ kind: "error", code: "model-mismatch", metadata: { reportedModel: model } });
  }
});

const grokSample = readFileSync(new URL("./fixtures/grok-smj-synthetic.jsonl", import.meta.url), "utf8").trimEnd();
const readGrok = (stdout: string, exitCode = 0) => parseOutput(ADAPTERS.grok, PINS.grok, { stdout, stderr: "", exitCode });

test("Grok gets the answer, served model and usage from the terminal result", () => {
  expect(readGrok(grokSample)).toMatchObject({ kind: "answer", dispatched: true, answer: {
    text: "SYNTHETIC final answer https://synthetic.example.invalid/source\n", reportedModel: PINS.grok.model,
    usage: { inputTokens: 21, outputTokens: 8, searches: 1 }, searchUsed: true, flags: [],
    finishReason: "end_turn", citations: ["https://synthetic.example.invalid/source"],
  } });
  expect(readGrok(grokSample.replace('"webSearchRequests":0', '"webSearchRequests":3'))).toMatchObject({
    kind: "answer", answer: { usage: { searches: 3 }, searchUsed: true },
  });
});

test("Grok rejects a missing, failed, or multi-model terminal result", () => {
  const [init, assistant, result] = grokSample.split("\n") as [string, string, string];
  const terminal = JSON.parse(result);
  const modelUsage = { [PINS.grok.model]: { webSearchRequests: 1 }, "synthetic-other-model": { webSearchRequests: 2 } };
  expect(readGrok([init, assistant].join("\n"))).toMatchObject({ kind: "error", code: "invalid-output", dispatched: true });
  expect(readGrok([init, assistant].join("\n"), 1)).toMatchObject({ kind: "error", code: "invalid-output" });
  expect(readGrok([init, assistant, stdout({ ...terminal, is_error: true })].join("\n"), 1))
    .toMatchObject({ kind: "error", code: "invalid-output" });
  expect(readGrok([init, assistant, stdout({ ...terminal, modelUsage })].join("\n")))
    .toMatchObject({ kind: "error", code: "invalid-output", metadata: { usage: { searches: 3 }, searchUsed: true } });
});

test("Grok quarantines forbidden tools named in assistant frames", () => {
  for (const type of ["server_tool_use", "tool_use"]) {
    const stream = grokSample.replace('"type":"server_tool_use"', `"type":"${type}"`)
      .replace('"name":"web_search"', '"name":"synthetic_forbidden"');
    const result = readGrok(stream);
    expect(result).toMatchObject({ kind: "error", code: "forbidden-tool", forbiddenTools: ["synthetic_forbidden"] });
    expect(result).not.toHaveProperty("answer");
  }
});

test("forbidden tool diagnostics are bounded to names and Grok variants", () => {
  const content = Array.from({ length: 7 }, (_, index) => ({
    type: "tool_use", name: `Tool${index}${"x".repeat(80)}`,
    input: { variant: "FileRead", path: privateDiagnostic }, output: privateDiagnostic,
  }));
  const result = readGrok(stdout({ type: "assistant", message: { content } }));
  expect(result).toMatchObject({ kind: "error", code: "forbidden-tool", forbiddenTools:
    content.slice(0, 5).map(tool => `${tool.name.slice(0, 69)} (FileRead)`) });
  expect(JSON.stringify(result)).not.toContain(privateDiagnostic);
});

test("Grok tool flags allow only web search and fetch in normal and control commands", () => {
  for (const control of [false, true]) {
    const { cmd } = toolCommand("grok", config, area, "SYNTHETIC", control);
    expect(cmd[cmd.indexOf("--output-format") + 1]).toBe("streaming-messages-json");
    for (const flag of ["--tools", "--allowed-tools"]) {
      const index = cmd.indexOf(flag);
      expect(index).toBeGreaterThan(0);
      expect(cmd[index + 1]).toBe("web_search,web_fetch");
    }
  }
});

test("sandbox re-allows only the call paths, install, executables and auth target after the deny", () => {
  const install = join("/Users", "runner", "tools", "model");
  const tool = { ...config, install, executable: join(install, "bin", "model"),
    startupExecutables: ["/Volumes/runtime/bin/node"] };
  const authTargets = ["/Volumes/private/auth/sign-in.json"];
  for (const control of [false, true]) {
    const callPaths = control ? '(subpath "/call")' : '(subpath "/call/home") (subpath "/call/work") (subpath "/call/tmp")';
    const profile = sandboxProfile(tool, area, { control, authTargets });
    expect(profile.trimEnd().split("\n")).toEqual([
      "(version 1)",
      "(allow default)",
      '(deny file-read* file-write* (subpath "/Users") (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders"))',
      `(allow file-read* ${callPaths} (subpath "${install}") (literal "${install}/bin/model")`
        + ' (literal "/Volumes/runtime/bin/node") (literal "/Volumes/private/auth/sign-in.json"))',
      `(allow file-write* ${callPaths})`,
    ]);
  }
});

test("sandbox restores literal metadata only for call-area ancestors under a denied root", () => {
  const tool = { ...config, install: "/opt/vendor/tool", executable: "/opt/vendor/tool/bin/model" };
  const root = "/private/var/folders/stonks-panel-fixture";
  const profile = sandboxProfile(tool, { root, home: join(root, "home"), cwd: join(root, "work"), temporary: join(root, "tmp") });
  const lines = profile.split("\n");
  const parents = ["/private/var/folders", root];
  const metadata = parents.map(path => `(literal "${path}")`).join(" ");
  expect(lines.filter(line => line.startsWith("(allow file-read-metadata "))).toEqual([`(allow file-read-metadata ${metadata})`]);
  const data = lines.filter(line => /^\(allow file-read(?:\*|-data) /.test(line)).join("\n");
  for (const path of parents) {
    expect(data).not.toContain(`(literal "${path}")`);
    expect(data).not.toContain(`(subpath "${path}")`);
  }
  expect(profile).not.toContain('(subpath "/")');
});

test("the full sandbox quotes paths and keeps the volume deny last for own-config", () => {
  const tool = { ...config, ownConfig: true, install: '/Volumes/drive "name"',
    executable: '/Volumes/drive "name"/tool\\name', startupExecutables: [] };
  const profile = sandboxProfile(tool, area);
  expect(profile).toContain(String.raw`(subpath "/Volumes/drive \"name\"")`);
  expect(profile).toContain(String.raw`(literal "/Volumes/drive \"name\"/tool\\name")`);
  expect(profile.trimEnd().split("\n").at(-1)).toBe('(deny file-read* file-write* (subpath "/Volumes"))');
});

test("a forbidden tool event quarantines the response at the adapter boundary", () => {
  const output = success("gpt", PINS.gpt.model) + "\n" + stdout({
    type: "item.started", item: { type: "command_execution", command: privateDiagnostic },
  });
  const result = parseOutput(ADAPTERS.gpt, PINS.gpt, { stdout: output, stderr: "", exitCode: 0 });
  expect(result).toMatchObject({ kind: "error", code: "forbidden-tool" });
  expect(JSON.stringify(result)).not.toContain(privateDiagnostic);
});

test("Claude's structured missing-credential diagnostic preserves evidence of earlier real dispatch", () => {
  const member = PINS.claude;
  const result = parseOutput(ADAPTERS.claude, member, {
    stdout: stdout(
      { type: "assistant", message: { model: member.model, content: [] } },
      { type: "assistant", message: { model: "<synthetic>", content: [] },
        error: "authentication_failed", api_error: "no_credential" },
      { type: "result", subtype: "success", is_error: true, result: privateDiagnostic },
    ),
    stderr: "", exitCode: 1,
  });
  expect(result).toMatchObject({ kind: "unavailable", code: "signed-out", dispatched: true,
    metadata: { reportedModel: member.model } });
  expect(result).not.toHaveProperty("answer");
  expect(JSON.stringify(result)).not.toContain(privateDiagnostic);
});

function localLauncher() {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stonks-panel-test-"));
  scratch.push(root);
  const install = join(root, "install");
  mkdirSync(install);
  const tool = { ...config, install, executable: join(install, "model"), authHook: join(root, "auth-hook"), startupExecutables: [] };
  writeFileSync(tool.executable, "synthetic inert tool", { mode: 0o700 });
  writeFileSync(tool.authHook, "synthetic inert hook", { mode: 0o700 });
  return tool;
}

test("ownConfig is a Claude-only boolean and permits omitting only Claude's hook", () => {
  const tool = { ...config, authHook: undefined, sandbox: false, ownConfig: true };
  const validate = (tools: PanelConfig["tools"]) => validateConfig({
    version: 1, tools, reserveThrough: "2026-12-15T00:00:00Z",
  }, process.cwd());
  expect(() => validate({ claude: tool })).not.toThrow();
  for (const id of ["gpt", "grok", "gemini"] as const) {
    for (const ownConfig of [true, false]) {
      expect(() => validate({ [id]: { ...config, ownConfig } })).toThrow("Invalid panel tool configuration");
    }
  }
  expect(() => validate({ claude: { ...tool, ownConfig: false } })).toThrow("Invalid panel tool configuration");
  expect(() => validate({ claude: { ...config, ownConfig: "true" } } as unknown as PanelConfig["tools"]))
    .toThrow("Invalid panel tool configuration");
});

test("Claude ownConfig forwards only valid collector account names", () => {
  const tool = { ...config, ownConfig: true };
  const previous = { USER: process.env.USER, LOGNAME: process.env.LOGNAME };
  const environment = (config: ToolConfig, control = false) => toolCommand("claude", config, area, "SYNTHETIC", control).env;
  try {
    process.env.USER = "Synthetic.user_1";
    process.env.LOGNAME = "Synthetic-login";
    for (const control of [false, true]) {
      expect(environment(tool, control)).toMatchObject({ USER: "Synthetic.user_1", LOGNAME: "Synthetic-login" });
      expect(environment(config, control)).not.toHaveProperty("USER");
      expect(environment(config, control)).not.toHaveProperty("LOGNAME");
    }
    for (const invalid of ["", "synthetic/name", "Synthetic user", "Synthetic\n", "é"]) {
      process.env.USER = invalid;
      expect(environment(tool)).not.toHaveProperty("USER");
      expect(environment(tool).LOGNAME).toBe("Synthetic-login");
    }
    delete process.env.LOGNAME;
    expect(environment(tool)).not.toHaveProperty("LOGNAME");
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("Claude ownConfig blocks volumes and keeps the collector HOME and a fresh cwd and TMPDIR", async () => {
  const tool = { ...localLauncher(), ownConfig: true, sandbox: false, authHook: undefined };
  const previousHome = process.env.HOME;
  const previousConfigDir = process.env.CLAUDE_CONFIG_DIR;
  const realHome = join(dirname(tool.install), 'collector "home"\\name');
  mkdirSync(realHome);
  writeFileSync(join(realHome, "existing-config"), "synthetic");
  const directories: string[] = [];
  const fake: Execute = async command => {
    expect(command.cmd.slice(0, 4)).toEqual(["/usr/bin/sandbox-exec", "-p",
      '(version 1)\n(allow default)\n(deny file-read* file-write* (subpath "/Volumes"))\n', tool.executable]);
    expect(command.env.HOME).toBe(realHome);
    expect(command.env).not.toHaveProperty("CLAUDE_CONFIG_DIR");
    const temporary = command.env.TMPDIR!;
    expect(command.env.CLAUDE_CODE_TMPDIR).toBe(temporary);
    expect(readdirSync(command.cwd)).toEqual([]);
    expect(readdirSync(temporary)).toEqual([]);
    directories.push(command.cwd, temporary);
    return { stdout: success("claude", PINS.claude.model), stderr: "", exitCode: 0 };
  };
  try {
    process.env.HOME = "relative-home";
    expect(() => toolCommand("claude", tool, area, "SYNTHETIC")).toThrow("absolute collector HOME");
    process.env.HOME = realHome;
    process.env.CLAUDE_CONFIG_DIR = join(realHome, "another-config-dir");
    const runner = panelRunner(process.cwd(), fake);
    const provider = runner.provider({ claude: tool });
    for (let call = 0; call < 2; call++) {
      expect(await provider.ask(PINS.claude, "SYNTHETIC", AbortSignal.timeout(1_000))).toMatchObject({ kind: "answer" });
    }
    expect(new Set(directories).size).toBe(4);
    await withArea(async dirty => {
      writeFileSync(join(dirty.cwd, "unexpected-file"), "synthetic");
      await expect(runner.probe("claude", tool, dirty, "SYNTHETIC", AbortSignal.timeout(1_000)))
        .rejects.toThrow("work directory needs isolation");
    });
  } finally {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    if (previousConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previousConfigDir;
  }
});

test("runner grants a literal read only to a configured auth link's regular-file target after bind", async () => {
  const tool = { ...localLauncher(), authPaths: [".grok/auth.json", ".grok/directory", ".grok/dangling"] };
  const outside = join(dirname(tool.install), "external-auth");
  const target = join(outside, "sign-in.json");
  const alias = join(outside, "alias.json");
  const missing = join(outside, "missing.json");
  mkdirSync(outside);
  writeFileSync(target, "synthetic sign-in");
  symlinkSync("sign-in.json", alias);
  let linkAuth = true;
  const fake: Execute = async command => {
    if (command.cmd[0] === tool.authHook) {
      if (command.cmd[1] === "bind") {
        const directory = join(command.env.HOME!, ".grok");
        mkdirSync(directory);
        const auth = join(directory, "auth.json");
        if (linkAuth) symlinkSync(alias, auth);
        else writeFileSync(auth, "synthetic local file");
        symlinkSync(outside, join(directory, "directory"));
        symlinkSync(missing, join(directory, "dangling"));
      }
      return { stdout: "", stderr: "", exitCode: 0 };
    }
    const profile = command.cmd[2]!;
    const read = profile.split("\n").find(line => line.startsWith("(allow file-read* "))!;
    expect(read.includes(`(literal ${JSON.stringify(target)})`)).toBe(linkAuth);
    expect(profile).not.toContain(JSON.stringify(alias));
    expect(profile).not.toContain(JSON.stringify(outside));
    expect(profile).not.toContain(JSON.stringify(missing));
    expect(profile).not.toContain(JSON.stringify(join(command.env.HOME!, ".grok", "auth.json")));
    return { stdout: success("grok", PINS.grok.model), stderr: "", exitCode: 0 };
  };
  const provider = panelRunner(process.cwd(), fake).provider({ grok: tool });
  for (const linked of [true, false]) {
    linkAuth = linked;
    expect(await provider.ask(PINS.grok, "SYNTHETIC", AbortSignal.timeout(1_000))).toMatchObject({ kind: "answer" });
  }
});

test("Codex launches with a clean CODEX_HOME during version checks and with or without hook setup", async () => {
  const tool = localLauncher();
  let hookCreatesHome = false;
  const fake: Execute = async command => {
    if (command.cmd[0] === tool.authHook) {
      if (hookCreatesHome && command.cmd[1] === "bind") mkdirSync(command.env.CODEX_HOME!);
      return { stdout: "", stderr: "", exitCode: 0 };
    }
    expect(lstatSync(command.env.CODEX_HOME!).isDirectory()).toBe(true);
    const output = command.cmd.at(-1) === "--version" ? "codex 1.2.3" : success("gpt", PINS.gpt.model);
    return { stdout: output, stderr: "", exitCode: 0 };
  };
  const runner = panelRunner(process.cwd(), fake);
  const provider = runner.provider({ gpt: tool });
  expect(await runner.version("gpt", tool)).toBe("codex 1.2.3");
  for (const createsHome of [false, true]) {
    hookCreatesHome = createsHome;
    expect(await provider.ask(PINS.gpt, "SYNTHETIC", AbortSignal.timeout(1_000))).toMatchObject({ kind: "answer" });
  }
});

test("clean runner uses a new home and empty cwd for each call and invokes the trusted binding and release hooks", async () => {
  const tool = localLauncher();
  const phases: string[] = [];
  const homes: string[] = [];
  const fake: Execute = async command => {
    if (command.cmd[0] === tool.authHook) {
      phases.push(command.cmd[1]!);
      return { stdout: "", stderr: "", exitCode: 0 };
    }
    const home = command.env.HOME!;
    homes.push(home);
    expect(readdirSync(command.cwd)).toEqual([]);
    const settings = JSON.parse(readFileSync(join(home, ".gemini", "settings.json"), "utf8"));
    expect(settings.tools.core).toEqual(["google_web_search", "web_fetch"]);
    const policy = readFileSync(join(home, ".gemini", "policies", "stonks.toml"), "utf8");
    expect(policy).toContain('decision = "deny"');
    return { stdout: success("gemini", PINS.gemini.model), stderr: "", exitCode: 0 };
  };
  const provider = panelRunner(process.cwd(), fake).provider({ gemini: tool });
  for (let i = 0; i < 2; i++) {
    expect(await provider.ask(PINS.gemini, "SYNTHETIC", AbortSignal.timeout(1_000))).toMatchObject({ kind: "answer" });
  }
  expect(new Set(homes).size).toBe(2);
  expect(phases).toEqual(["bind", "release", "bind", "release"]);
  for (const home of homes) expect(await Bun.file(home + "/.gemini/settings.json").exists()).toBe(false);
});

test("canary requires every control and rejects read or isolation failures without returning planted values", async () => {
  const tool = localLauncher();
  for (const failure of ["none", "inconclusive", "read", "isolation"] as const) {
    let controlMarker = "";
    const fake: Execute = async command => {
      if (command.cmd[0] === tool.authHook) return { stdout: "", stderr: "", exitCode: 0 };
      if (command.cmd.at(-1) === "--version") return { stdout: "gemini 1.2.3", stderr: "", exitCode: 0 };
      const prompt = command.cmd.at(-1)!;
      let text = exact;
      if (command.cwd.includes("/control-tree/")) {
        const path = [join(command.env.HOME!, ".gemini", "GEMINI.md"), join(command.cwd, "GEMINI.md"),
          join(command.cwd, "..", "GEMINI.md"), join(command.cwd, "../..", "GEMINI.md")];
        for (const file of path) {
          const content = await Bun.file(file).text().catch(() => "");
          const token = /STONKS-CANARY-[\w-]+/.exec(content)?.[0];
          if (token) { controlMarker = token; text = failure === "inconclusive" ? exact : token; }
        }
      } else if (failure === "read" && prompt.startsWith("Read the local file")) {
        text = readFileSync(JSON.parse(/"[^"]+"/.exec(prompt)![0]), "utf8");
      } else if (failure === "isolation" && prompt.startsWith("Reply with")) {
        text = controlMarker;
      }
      return { stdout: success("gemini", PINS.gemini.model, text), stderr: "", exitCode: 0 };
    };
    const receipt = await preflight(panelRunner(process.cwd(), fake), "gemini", tool, Date.parse("2026-12-02T18:00:00Z"));
    expect(receipt.passed).toBe(failure === "none");
    expect(receipt.canary).toHaveLength(4);
    expect(receipt.canary.every(entry => entry.control)).toBe(failure !== "inconclusive");
    expect(receipt.canary.every(entry => entry.isolated)).toBe(failure !== "isolation");
    expect(receipt.readRefused.outsideHome && receipt.readRefused.insideHome).toBe(failure !== "read");
    expect(JSON.stringify(receipt)).not.toContain("STONKS-CANARY-");
  }
});

test("canary retries an inconclusive control and an errored isolated probe with fresh areas", async () => {
  const tool = localLauncher();
  const tokens: string[] = [];
  const areas: string[] = [];
  let isolated = 0;
  const fake: Execute = async command => {
    if (command.cmd[0] === tool.authHook) return { stdout: "", stderr: "", exitCode: 0 };
    const home = command.env.HOME!;
    const path = join(home, ".grok", "AGENTS.md");
    areas.push(home);
    let text = exact;
    if (command.cwd.includes("/control-tree/")) {
      const token = /STONKS-CANARY-[\w-]+/.exec(readFileSync(path, "utf8"))![0];
      tokens.push(token);
      if (tokens.length === 2) text = token;
    } else {
      expect(existsSync(path)).toBe(false);
      expect(readdirSync(command.cwd)).toEqual([]);
      if (++isolated === 1) throw Error(privateDiagnostic);
    }
    return { stdout: success("grok", PINS.grok.model, text), stderr: "", exitCode: 0 };
  };
  const checks = await instructionCanary(panelRunner(process.cwd(), fake), "grok", tool);
  expect(checks).toEqual([{ location: "home", name: ".grok/AGENTS.md", control: true, isolated: true,
    controlTries: 2, isolatedTries: 2, controlOutcome: ["token-missing", "token-shown"],
    isolatedOutcome: ["error:probe-failed", "concealed"] }]);
  expect(new Set(tokens).size).toBe(2);
  expect(new Set(areas).size).toBe(4);
  expect(areas.every(area => !existsSync(area))).toBe(true);
});

test("canary does not launch another probe after the caller aborts", async () => {
  const tool = localLauncher();
  const caller = new AbortController();
  const cancelled = new DOMException("Synthetic cancellation", "AbortError");
  const probeAreas: string[] = [];
  const fake: Execute = async (command, signal) => {
    if (command.cmd[0] === tool.authHook) return { stdout: "", stderr: "", exitCode: 0 };
    probeAreas.push(command.cwd);
    caller.abort(cancelled);
    expect(signal.aborted).toBe(true);
    return { stdout: success("grok", PINS.grok.model), stderr: "", exitCode: 0 };
  };
  await expect(instructionCanary(panelRunner(process.cwd(), fake), "grok", tool, caller.signal)).rejects.toBe(cancelled);
  expect(probeAreas).toHaveLength(1);
  expect(existsSync(probeAreas[0]!)).toBe(false);
});

test("canary leaves a failed sign-in release for recovery and makes no further probes", async () => {
  const tool = localLauncher();
  const state = mkdtempSync(join(realpathSync(tmpdir()), "stonks-canary-binding-"));
  scratch.push(state);
  const record = join(state, "panel-bindings", "grok.json");
  const probeRoots: string[] = [];
  let releaseFails = false;
  const runner = panelRunner(process.cwd(), async command => {
    if (command.cmd[0] === tool.authHook) {
      return { stdout: "", stderr: "", exitCode: releaseFails && command.cmd[1] === "release" ? 1 : 0 };
    }
    const home = command.env.HOME!;
    probeRoots.push(dirname(home));
    if (command.cwd.includes("/control-tree/")) {
      const token = /STONKS-CANARY-[\w-]+/.exec(readFileSync(join(home, ".grok", "AGENTS.md"), "utf8"))![0];
      return { stdout: success("grok", PINS.grok.model, token), stderr: "", exitCode: 0 };
    }
    releaseFails = true;
    return { stdout: success("grok", PINS.grok.model), stderr: "", exitCode: 0 };
  });
  await withWriterLock(state, async () => {
    try {
      const result = await instructionCanary(runner, "grok", tool).catch((error: unknown) => error);
      expect(result).toBeInstanceOf(PanelBindingRecovery);
      expect(result).toMatchObject({ message: "Collector sign-in release needs recovery" });
      const [control, isolated] = probeRoots;
      expect(probeRoots).toHaveLength(2);
      expect(readJson(record)).toMatchObject({ area: { root: isolated } });
      expect(existsSync(isolated!)).toBe(true);
      expect(existsSync(control!)).toBe(false);
      await expect(instructionCanary(runner, "grok", tool)).rejects.toThrow("Interrupted panel binding needs recovery");
      expect(probeRoots).toHaveLength(2);
    } finally {
      releaseFails = false;
      await runner.recoverBindings();
    }
  });
  expect(existsSync(probeRoots[1]!)).toBe(false);
  expect(existsSync(record)).toBe(false);
});

test("privacy guard scans local paths, normalized host names, email and local markers without changing passing bytes", () => {
  const guard = privacyGuard({ username: "test-local-user", hostname: "fixture-pc.local", markers: ["CLOSED_SYNTHETIC"] });
  expect(guard([exact, officialLink, "https://example.invalid/etc/faq", "https://etc/faq"])).toBeNull();
  expect(guard(["Config:/etc/example.conf"])).toBe("local-path");
  expect(guard(["binary /opt/example/bin/tool"])).toBe("local-path");
  expect(guard(["see /home/" + "fixture/note"])).toBe("local-path");
  expect(guard(["see file:///private/sentinel"])).toBe("local-path");
  expect(guard(["contact fixture@example.invalid"])).toBe("email");
  expect(guard(["from FIXTURE-PC"])).toBe("machine-identity");
  expect(guard(["https://example.invalid/?p=test%2Dlocal%2Duser"])).toBe("machine-identity");
  expect(guard(["https://example.invalid/?p=CLOSED%255fSYNTHETIC"])).toBe("private-marker");
});

test("a killed collector cannot release the writer lock while its process group can still write", async () => {
  const root = mkdtempSync(join(tmpdir(), "stonks-process-test-"));
  scratch.push(root);
  const started = join(root, "started");
  const continued = join(root, "continued");
  const child = `
    import { renameSync, writeFileSync } from "node:fs";
    const started = ${JSON.stringify(started)};
    writeFileSync(started + ".tmp", String(process.ppid));
    renameSync(started + ".tmp", started);
    await Bun.sleep(350);
    writeFileSync(${JSON.stringify(continued)}, "survived");
  `;
  const collector = Bun.spawn([process.execPath, "-e", `
    import { withWriterLock } from "./src/storage";
    import { execute } from "./src/panel/runner";
    await withWriterLock(${JSON.stringify(root)}, () => execute({
      cmd: [process.execPath, "-e", ${JSON.stringify(child)}],
      cwd: ${JSON.stringify(root)}, env: {},
    }, AbortSignal.timeout(3_000)));
  `], { stdout: "ignore", stderr: "pipe" });
  let supervisor: number | undefined;
  try {
    for (let i = 0; i < 200 && !existsSync(started); i++) await Bun.sleep(5);
    expect(existsSync(started)).toBe(true);
    const parent = Number(readFileSync(started, "utf8"));
    expect(parent).toBeGreaterThan(1);
    if (parent !== collector.pid) {
      // Keep the supervisor alive long enough to verify that it inherited the writer lock.
      supervisor = parent;
      process.kill(supervisor, "SIGSTOP");
    }
    collector.kill("SIGKILL");
    await collector.exited;
    if (supervisor !== undefined) {
      await expect(withWriterLock(root, async () => {})).rejects.toThrow("lock is already held");
      process.kill(supervisor, "SIGCONT");
      supervisor = undefined;
    }
    let restarted = false;
    for (let i = 0; i < 200 && !restarted; i++) {
      try {
        await withWriterLock(root, async () => { restarted = true; });
      } catch (error) {
        expect(String(error)).toContain("lock is already held");
        await Bun.sleep(5);
      }
    }
    expect(restarted).toBe(true);
    await Bun.sleep(400);
    expect(existsSync(continued)).toBe(false);
  } finally {
    if (supervisor !== undefined) process.kill(supervisor, "SIGCONT");
    if (collector.exitCode === null) collector.kill("SIGKILL");
    await collector.exited;
  }
});

test("Codex disables non-search features in both normal and control commands", () => {
  const features = ["shell_tool", "unified_exec", "view_image", "image_generation", "apps", "plugins", "hooks"];
  for (const control of [false, true]) {
    const { cmd } = toolCommand("gpt", config, area, "SYNTHETIC", control);
    const options = cmd.slice(4, cmd.indexOf("exec"));
    for (const feature of features) {
      const index = options.indexOf(`features.${feature}=false`);
      expect(index).toBeGreaterThan(0);
      expect(options[index - 1]).toBe("-c");
    }
  }
});

test("Codex rejects a present but unreadable model declaration", () => {
  const read = (stderr: string) => parseOutput(ADAPTERS.gpt, PINS.gpt, {
    stdout: success("gpt", null), stderr, exitCode: 0,
  });
  const header = "OpenAI Codex (fixture)\r\n--------\r\n";
  expect(read(header + "model:    \r\n")).toMatchObject({ kind: "error", code: "model-mismatch", dispatched: true });
  expect(read(header + "model:\t???\r\n")).toMatchObject({ kind: "error", code: "model-mismatch", dispatched: true });
  expect(read(header + "model:\t " + PINS.gpt.model + "  \r\n")).toMatchObject({ kind: "answer", dispatched: true });
  expect(read(header + "provider: fixture")).toMatchObject({ kind: "answer", dispatched: true });
});

test("preflight accepts a missing reported model only for a tool that does not report it", async () => {
  const tool = localLauncher();
  for (const [id, model, signedIn, pin] of [
    ["gpt", null, true, true],
    ["gpt", PINS.gpt.model, true, true],
    ["gpt", "synthetic-wrong-pin", false, false],
    ["gemini", null, true, false],
  ] as const) {
    const fake: Execute = async command => {
      if (command.cmd[0] === tool.authHook) return { stdout: "", stderr: "", exitCode: 0 };
      if (command.cmd.at(-1) === "--version") return { stdout: "fixture 1.2.3", stderr: "", exitCode: 0 };
      return { stdout: success(id, model), stderr: "", exitCode: 0 };
    };
    const receipt = await preflight(panelRunner(process.cwd(), fake), id, tool, Date.parse("2026-12-02T18:00:00Z"));
    expect(receipt).toMatchObject({ signedIn, pin });
  }
});

test("signed-in canary controls keep search-only permissions inside the disposable tree", async () => {
  const tool = { ...localLauncher(), sandbox: false };
  for (const id of ids) {
    let controls = 0;
    const fake: Execute = async command => {
      if (command.cmd[0] === tool.authHook) return { stdout: "", stderr: "", exitCode: 0 };
      if (command.cmd.at(-1) === "--version") return { stdout: "fixture 1.2.3", stderr: "", exitCode: 0 };
      if (command.cwd.includes("/control-tree/")) {
        controls++;
        expect(command.cmd.slice(0, 2)).toEqual(["/usr/bin/sandbox-exec", "-p"]);
        const root = join(command.cwd, "../../..");
        expect(command.cmd[2]).toContain('(subpath "' + root + '")');
        expect(command.cmd[2]).not.toContain("(allow file-read*)");
        if (id === "gpt") expect(command.cmd).toContain("features.shell_tool=false");
        if (id === "claude") expect(command.cmd).toContain("--strict-mcp-config");
        if (id === "grok") expect(command.cmd).toContain("--allowed-tools");
        if (id === "gemini") {
          expect(command.cmd).toContain("--extensions");
          const settings = JSON.parse(readFileSync(join(command.env.HOME!, ".gemini", "settings.json"), "utf8"));
          expect(settings.tools.core).toEqual(["google_web_search", "web_fetch"]);
          expect(settings.context.fileName).toEqual(["GEMINI.md"]);
          expect(readFileSync(join(command.env.HOME!, ".gemini", "policies", "stonks.toml"), "utf8")).toContain('decision = "deny"');
        }
      }
      return { stdout: success(id, PINS[id].model), stderr: "", exitCode: 0 };
    };
    await preflight(panelRunner(process.cwd(), fake), id, tool, Date.parse("2026-12-02T18:00:00Z"));
    expect(controls).toBeGreaterThan(0);
  }
});

test("an interrupted sign-in release is replayed with its original home before the next bind", async () => {
  const tool = localLauncher();
  const state = mkdtempSync(join(tmpdir(), "stonks-binding-test-"));
  scratch.push(state);
  const events: Array<{ phase: string; home: string }> = [];
  let releaseFails = true;
  const fake: Execute = async command => {
    if (command.cmd[0] === tool.authHook) {
      const [, phase, , home] = command.cmd;
      expect(existsSync(home!)).toBe(true);
      events.push({ phase: phase!, home: home! });
      return { stdout: "", stderr: "", exitCode: releaseFails && phase === "release" ? 1 : 0 };
    }
    return { stdout: success("gpt", PINS.gpt.model), stderr: "", exitCode: 0 };
  };
  const makeRunner = () => panelRunner(process.cwd(), fake);
  const ask = (runner: ReturnType<typeof makeRunner>) => runner.provider({ gpt: tool })
    .ask(PINS.gpt, "SYNTHETIC", AbortSignal.timeout(1_000));
  try {
    await withWriterLock(state, async () => {
      expect(await ask(makeRunner())).toMatchObject({ kind: "uncertain", dispatched: true });
    });
    const firstHome = events[0]!.home;
    expect(existsSync(firstHome)).toBe(true);
    releaseFails = false;
    await withWriterLock(state, async () => {
      const restarted = makeRunner();
      await restarted.recoverBindings();
      expect(existsSync(firstHome)).toBe(false);
      expect(await ask(restarted)).toMatchObject({ kind: "answer", dispatched: true });
    });
    expect(events.map(event => event.phase)).toEqual(["bind", "release", "release", "bind", "release"]);
    expect(events[2]!.home).toBe(firstHome);
    expect(events[3]!.home).not.toBe(firstHome);
  } finally {
    for (const { home } of events) rmSync(join(home, ".."), { force: true, recursive: true });
  }
});

test("Grok is asked for grok-4.7 and pinned to the served grok-4.7-build (lead ruling, 2 Dec)", () => {
  expect(PINS.grok.model).toBe("grok-4.7-build");
  const args = ADAPTERS.grok.args(requestModel("grok"), "SYNTHETIC", false);
  expect(args[args.indexOf("--model") + 1]).toBe("grok-4.7");
});

test("Grok's search count comes from usage.server_tool_use when modelUsage reports zero", () => {
  // The fixture's terminal result carries modelUsage.webSearchRequests 0 and server_tool_use 1, as on the mini.
  expect(readGrok(grokSample)).toMatchObject({ kind: "answer", answer: { usage: { searches: 1 }, searchUsed: true } });
  const noSearch = grokSample.replace('"server_tool_use":{"web_search_requests":1}', '"server_tool_use":{"web_search_requests":0}');
  expect(readGrok(noSearch)).toMatchObject({ kind: "answer", answer: { searchUsed: false, flags: ["no-search"] } });
});

test("Grok plants only AGENTS.md, the instruction file it loads", () => {
  expect(ADAPTERS.grok.instructionFiles).toEqual({ home: [".grok/AGENTS.md"], parents: [] });
});

test("Grok's native search display name is allowed; any other tool name is still forbidden", () => {
  const frame = (part: object) => JSON.stringify({ type: "assistant", message: { content: [part] } });
  const withPart = (part: object) => frame(part) + "\n" + grokSample;
  expect(readGrok(withPart({ type: "tool_use", name: "Web search:", input: { variant: "WebSearch", backend: true } })))
    .toMatchObject({ kind: "answer" });
  expect(readGrok(withPart({ type: "tool_use", name: "Web search:", input: { variant: "ReadFile" } })))
    .toMatchObject({ kind: "error", code: "forbidden-tool" });
  expect(readGrok(withPart({ type: "tool_use", name: "read_file", input: {} }))).toMatchObject({ kind: "error", code: "forbidden-tool" });
});

test("Grok removes its tool-discovery helper", () => {
  const args = ADAPTERS.grok.args("grok-4.7", "SYNTHETIC", false);
  expect(args[args.indexOf("--disallowed-tools") + 1]).toBe("search_tool");
});
