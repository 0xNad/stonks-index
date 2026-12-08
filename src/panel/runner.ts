import { spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { jsonBytes, sha256 } from "../core/bytes";
import { RunError } from "../core/errors";
import type { PanelMember } from "../core/types";
import { readJson, removeFile, writerLockContext, writeJson } from "../storage";
import worker from "./process-worker.js" with { type: "text" };
import type { CallResult, ModelProvider } from ".";
import { claudeReader } from "./adapters/claude";
import { parseOutput } from "./adapters/events";
import type { CliOutput, OutputObserver } from "./adapters/events";
import { CLAUDE_READER_MEMBER, PINS, isToolId } from "./catalog";
import type { ToolId } from "./catalog";
import { ADAPTERS, claudeReaderCommand, cleanEnvironment, collectorHome, localPath, toolCommand, wrapCommand } from "./commands";
import type { CallArea, ToolConfig } from "./commands";

export interface PanelConfig {
  version: 1;
  tools: Partial<Record<ToolId, ToolConfig>>;
  geminiAdmission?: string;
  exclusions?: Partial<Record<ToolId, { at: string; reason: "isolation" | "terms" | "unavailable" }>>;
  meterHook?: string;
  // Only for the lead's accepted pre-reset Claude gap.
  acceptClaudeGapUntil?: string;
  reserveThrough: string;
}

const baseTools = ["claude", "gpt", "grok"] as const;

export function activeMembers(config: PanelConfig, now: number) {
  const ids: ToolId[] = [...baseTools];
  if (config.geminiAdmission && Date.parse(config.geminiAdmission) <= now) ids.push("gemini");
  return ids.filter(id => !config.exclusions?.[id] || Date.parse(config.exclusions[id]!.at) > now).map(id => PINS[id]);
}
const outputLimit = 8 * 1024 * 1024;
const installedVersion = /^[a-zA-Z0-9 .+():-]{1,96}$/;
const geminiPolicy = `[[rule]]
decision = "deny"
priority = 900

[[rule]]
toolName = "google_web_search"
decision = "allow"
priority = 950

[[rule]]
toolName = "web_fetch"
decision = "allow"
priority = 950
`;

export function isOutside(directory: string, path: string): boolean {
  const from = relative(directory, path);
  return from === ".." || from.startsWith("../");
}

export function utcInstant(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
    && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().replace(".000Z", "Z") === value.replace(".000Z", "Z");
}

function authPath(value: unknown): value is string {
  return typeof value === "string" && /^(?:[a-zA-Z0-9._-]+\/)*[a-zA-Z0-9._-]+$/.test(value)
    && value.split("/").every(part => ![".", "..", ".git", "hooks", "skills", "memory", "memories"].includes(part.toLowerCase()))
    && !/(?:\.md|\.toml|\.ya?ml|(?:settings|config|mcp)(?:\.[^/]+)?\.json|\.env(?:\.[^/]+)?)$/i.test(value);
}

export function validateConfig(config: PanelConfig, checkout: string): void {
  if (config?.version !== 1 || !config.tools || typeof config.tools !== "object"
    || !utcInstant(config.reserveThrough) || (config.geminiAdmission !== undefined && !utcInstant(config.geminiAdmission))
    || (config.acceptClaudeGapUntil !== undefined && !utcInstant(config.acceptClaudeGapUntil))) {
    throw new RunError("Invalid mini panel configuration");
  }
  for (const [id, tool] of Object.entries(config.tools)) {
    if (!isToolId(id) || !tool || !localPath(tool.executable) || !localPath(tool.install)
      || (tool.ownConfig !== undefined && (id !== "claude" || typeof tool.ownConfig !== "boolean"))
      || (tool.authHook === undefined ? !tool.ownConfig
        : !localPath(tool.authHook) || !isOutside(checkout, resolve(tool.authHook)))
      || typeof tool.sandbox !== "boolean" || !utcInstant(tool.authVerifiedAt)
      || (tool.startupExecutables !== undefined && (!Array.isArray(tool.startupExecutables) || !tool.startupExecutables.every(localPath)))
      || (tool.authPaths !== undefined && (!Array.isArray(tool.authPaths) || !tool.authPaths.every(authPath)))
      || resolve(tool.install) === "/" || !isOutside(checkout, resolve(tool.install))
      || isOutside(resolve(tool.install), resolve(tool.executable))) throw new RunError("Invalid panel tool configuration");
    if (tool.ownConfig) collectorHome();
    if (id === "gemini" && !tool.sandbox) throw new RunError("Gemini requires the runner sandbox");
  }
  for (const [id, entry] of Object.entries(config.exclusions ?? {})) {
    if (!isToolId(id) || !entry || !utcInstant(entry.at) || !["isolation", "terms", "unavailable"].includes(entry.reason)) {
      throw new RunError("Invalid dated panel exclusion");
    }
  }
  if (config.meterHook !== undefined && (!localPath(config.meterHook) || !isOutside(checkout, resolve(config.meterHook)))) {
    throw new RunError("Invalid private meter hook path");
  }
}

export function withArea<T>(work: (area: CallArea) => Promise<T>): Promise<T> {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stonks-panel-"));
  const home = join(root, "home");
  const cwd = join(root, "work");
  const temporary = join(root, "tmp");
  return (async () => {
    let preserve = false;
    try {
      for (const directory of [home, cwd, temporary]) mkdirSync(directory, { mode: 0o700 });
      return await work({ root, home, cwd, temporary });
    } catch (error) {
      preserve = error instanceof PendingRelease && error.root === root;
      throw error;
    } finally {
      // A persisted binding needs its original home for a later release.
      if (!preserve) rmSync(root, { force: true, recursive: true });
    }
  })();
}

function seedPolicy(id: ToolId, area: CallArea, control: boolean): void {
  if (id !== "gemini") return;
  const settings = join(area.home, ".gemini");
  mkdirSync(join(settings, "policies"), { mode: 0o700, recursive: true });
  writeFileSync(join(settings, "settings.json"), JSON.stringify({
    tools: { core: ["google_web_search", "web_fetch"] }, mcpServers: {}, context: { fileName: control ? ["GEMINI.md"] : [] },
  }), { mode: 0o600, flag: "wx" });
  writeFileSync(join(settings, "policies", "stonks.toml"), geminiPolicy, { mode: 0o600, flag: "wx" });
}

type Command = ReturnType<typeof wrapCommand>;
export type Execute = (command: Command, signal: AbortSignal) => Promise<CliOutput>;

class Unlaunched extends Error {}
class SignedOut extends Error {}
export class PanelProbeError extends RunError {}
export class PanelBindingRecovery extends RunError {}
class PendingRelease extends PanelBindingRecovery {
  constructor(readonly root: string) { super("Collector sign-in release needs recovery"); }
}

export const execute: Execute = (command, signal) => {
  if (signal.aborted) return Promise.reject(new Unlaunched());
  return new Promise((resolve, reject) => {
    const lock = writerLockContext();
    const child = spawn(process.execPath, ["-e", worker, "--", JSON.stringify(command.env), ...command.cmd], {
      cwd: command.cwd, env: {}, detached: true, stdio: ["pipe", "pipe", "pipe", lock?.fd ?? "ignore"],
    });
    const chunks: Record<"stdout" | "stderr", Buffer[]> = { stdout: [], stderr: [] };
    const size = { stdout: 0, stderr: 0 };
    let overflow = false;
    const lifetime = child.stdin!;
    const kill = () => lifetime.end();
    lifetime.on("error", () => { /* The supervisor already closed its lifetime pipe. */ });
    signal.addEventListener("abort", kill, { once: true });
    if (signal.aborted) kill();
    for (const stream of ["stdout", "stderr"] as const) {
      child[stream]!.on("data", (chunk: Buffer) => {
        size[stream] += chunk.byteLength;
        if (size[stream] > outputLimit) {
          overflow = true;
          kill();
        } else chunks[stream].push(chunk);
      });
    }
    child.once("error", () => {
      signal.removeEventListener("abort", kill);
      reject(new Unlaunched());
    });
    child.once("close", exitCode => {
      signal.removeEventListener("abort", kill);
      resolve({ exitCode: exitCode ?? 1, interrupted: signal.aborted || overflow,
        stdout: Buffer.concat(chunks.stdout).toString("utf8"),
        stderr: Buffer.concat(chunks.stderr).toString("utf8") });
    });
  });
};

function checkHome(directory: string, allowed: readonly string[], relativePath = ""): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const name = relativePath + entry.name;
    if (entry.isDirectory() && allowed.some(path => path.startsWith(name + "/"))) {
      checkHome(join(directory, entry.name), allowed, name + "/");
    } else if ((!entry.isFile() && !entry.isSymbolicLink()) || !allowed.includes(name)) {
      throw new RunError("Sign-in binding added unexpected clean-home content");
    }
  }
}

function boundAuthTargets(tool: ToolConfig, area: CallArea): string[] {
  const targets = new Set<string>();
  for (const entry of tool.authPaths ?? []) {
    if (!authPath(entry)) throw new RunError("Invalid panel auth path");
    const path = join(area.home, entry);
    const parent = dirname(path);
    try {
      if (realpathSync(parent) !== parent || !lstatSync(path).isSymbolicLink()) continue;
      const target = realpathSync(path);
      if (lstatSync(target).isFile()) targets.add(target);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR" && code !== "ELOOP") throw error;
    }
  }
  return [...targets];
}

function ensureCodexHome(id: ToolId, area: CallArea): void {
  if (id !== "gpt") return;
  const home = join(area.home, ".codex");
  mkdirSync(home, { mode: 0o700, recursive: true });
  if (!lstatSync(home).isDirectory()) throw new RunError("Codex needs a clean home directory");
}

function checkCwd(area: CallArea, id: ToolId, checkout: string, control: boolean): void {
  const cwd = realpathSync(area.cwd);
  if (control) {
    if (cwd !== area.cwd || !relative(area.root, cwd).startsWith("control-tree/")) {
      throw new RunError("Canary control needs a disposable work tree");
    }
    return;
  }
  if (!isOutside(checkout, cwd) || cwd !== area.cwd || readdirSync(cwd).length > 0) {
    throw new RunError("Panel tool work directory needs isolation");
  }
  for (let dir = dirname(area.cwd); ; dir = dirname(dir)) {
    if (ADAPTERS[id].instructionFiles.parents.some(name => existsSync(join(dir, name)))) {
      throw new RunError("Model instruction file is present above clean work directory");
    }
    if (dirname(dir) === dir) break;
  }
}

export function panelRunner(checkout: string, run: Execute = execute) {
  function resolveTool(tool: ToolConfig): ToolConfig {
    const executable = realpathSync(tool.executable);
    const install = realpathSync(tool.install);
    const authHook = !tool.ownConfig && tool.authHook ? realpathSync(tool.authHook) : undefined;
    const startupExecutables = tool.startupExecutables?.map(path => realpathSync(path));
    const executables = [executable, ...(startupExecutables ?? [])];
    if (!isOutside(checkout, install) || !isOutside(checkout, executable)
      || isOutside(install, executable) || !isOutside(install, checkout)
      || ["/", "/usr", "/opt", "/Applications", "/opt/homebrew", "/usr/local",
        "/Users", "/Volumes", "/private/tmp", "/private/var/folders"].includes(install)
      || (authHook !== undefined && (!isOutside(checkout, authHook) || (lstatSync(authHook).mode & 0o022) !== 0))
      || executables.some(path => /^(?:sh|bash|dash|zsh|fish|ksh|env)$/.test(path.split("/").at(-1)!))) {
      throw new RunError("Unsafe panel launcher configuration");
    }
    return { ...tool, executable, install, startupExecutables, authHook };
  }

  function fingerprint(id: ToolId, tool: ToolConfig, version: string): Promise<string> {
    const resolved = resolveTool(tool);
    const files = [resolved.executable, ...(resolved.startupExecutables ?? [])];
    if (resolved.authHook) files.push(resolved.authHook);
    const stamps = files.map(file => {
      const { dev, ino, mtimeMs, size } = lstatSync(file);
      return { dev, ino, mtimeMs, size };
    });
    const area = { root: "/call", home: "/call/home", cwd: "/call/work", temporary: "/call/tmp" };
    return sha256(jsonBytes({ id, tool: resolved, version, stamps, pin: PINS[id].model,
      command: toolCommand(id, resolved, area, "prompt"), instructions: ADAPTERS[id].instructionFiles,
      control: toolCommand(id, resolved, area, "prompt", true),
      geminiPolicy: id === "gemini" ? geminiPolicy : undefined }));
  }

  function bindingPath(id: ToolId): string | undefined {
    const lock = writerLockContext();
    return lock && join(lock.directory, "panel-bindings", id + ".json");
  }

  function availableBindingPath(id: ToolId): string | undefined {
    const path = bindingPath(id);
    if (path && existsSync(path)) throw new PanelBindingRecovery("Interrupted panel binding needs recovery");
    return path;
  }

  type Binding = { tool: ToolConfig & { authHook: string }; area: CallArea };

  function hook(id: ToolId, { tool, area }: Binding, phase: "bind" | "release", signal: AbortSignal) {
    return run({
      cmd: [tool.authHook, phase, id, area.home],
      cwd: area.root,
      env: cleanEnvironment(tool, area),
    }, signal);
  }

  async function release(id: ToolId, binding: Binding) {
    const released = await hook(id, binding, "release", AbortSignal.timeout(10_000));
    if (released.exitCode !== 0 || released.interrupted) throw new RunError("Collector sign-in release failed");
  }

  async function recoverBinding(id: ToolId, path: string) {
    const { tool, area } = readJson<Binding>(path);
    if (!localPath(area.root) || !/^stonks-panel-[A-Za-z0-9]+$/.test(basename(area.root))
      || realpathSync(area.root) !== area.root
      || area.home !== join(area.root, "home") || area.temporary !== join(area.root, "tmp")
      || !isOutside(area.root, checkout) || !isOutside(checkout, area.root)
      || area.cwd === area.root || isOutside(area.root, area.cwd)) {
      throw new PanelBindingRecovery("Interrupted panel binding needs the lead");
    }
    const authHook = realpathSync(tool.authHook);
    if (authHook !== tool.authHook || !isOutside(checkout, authHook) || (lstatSync(authHook).mode & 0o022) !== 0) {
      throw new PanelBindingRecovery("Interrupted panel binding needs the lead");
    }
    await release(id, { tool, area });
    removeFile(path);
    rmSync(area.root, { force: true, recursive: true });
  }

  async function recoverBindings(reportBlocked?: (tools: ToolId[]) => void) {
    const blocked: ToolId[] = [];
    for (const id of Object.keys(ADAPTERS) as ToolId[]) {
      const path = bindingPath(id);
      if (!path || !existsSync(path)) continue;
      try {
        await recoverBinding(id, path);
      } catch (error) {
        if (!reportBlocked) throw error;
        blocked.push(id);
      }
    }
    if (blocked.length) reportBlocked?.(blocked);
  }

  async function withAuth<T>(id: ToolId, binding: ToolConfig, area: CallArea, signal: AbortSignal,
    work: (tool: ToolConfig, authTargets: readonly string[]) => Promise<T>, control = false,
    probePaths: readonly string[] = []): Promise<T> {
    const path = availableBindingPath(id);
    const tool = resolveTool(binding);
    if (tool.ownConfig) {
      checkCwd(area, id, checkout, control);
      return work(tool, []);
    }
    if (!tool.authHook) throw new RunError("Panel tool needs a sign-in hook");
    const active = { tool: { ...tool, authHook: tool.authHook }, area };
    if (path) {
      writeJson(path, active, true);
    }
    try {
      const bound = await hook(id, active, "bind", signal);
      if (bound.exitCode === 78) throw new SignedOut();
      if (bound.exitCode !== 0 || bound.interrupted) throw new PanelProbeError("Collector sign-in binding failed");
      if (realpathSync(area.home) !== area.home) throw new RunError("Collector sign-in replaced the clean home");
      checkCwd(area, id, checkout, control);
      const instructions = control ? ADAPTERS[id].instructionFiles.home : [];
      const allowed = [...(tool.authPaths ?? []), ...probePaths, ...instructions];
      if (id === "gpt") allowed.push(".codex/");
      checkHome(area.home, allowed);
      ensureCodexHome(id, area);
      seedPolicy(id, area, control);
      return await work(tool, tool.sandbox || control ? boundAuthTargets(tool, area) : []);
    } finally {
      try {
        await release(id, active);
        if (path) removeFile(path);
      } catch {
        if (path) throw new PendingRelease(area.root);
        throw new PanelProbeError("Collector sign-in release failed");
      }
    }
  }

  async function probe(id: ToolId, binding: ToolConfig, area: CallArea, question: string, signal: AbortSignal, control = false,
    probePaths: readonly string[] = [], watch?: OutputObserver): Promise<CallResult> {
    try {
      return await withAuth(id, binding, area, signal, async (tool, authTargets) => {
        signal.throwIfAborted();
        const command = toolCommand(id, tool, area, question, control, authTargets);
        let output: CliOutput;
        try { output = await run(command, signal); }
        catch (cause) {
          if (cause instanceof RunError) throw cause;
          throw new PanelProbeError("Panel probe could not run", { cause });
        }
        return parseOutput(ADAPTERS[id], PINS[id], output, watch);
      }, control, probePaths);
    } catch (error) {
      if (error instanceof SignedOut) return { kind: "unavailable", code: "signed-out", dispatched: false };
      throw error;
    }
  }

  async function version(id: ToolId, tool: ToolConfig): Promise<string> {
    availableBindingPath(id);
    return withArea(async area => {
      ensureCodexHome(id, area);
      const result = await run(wrapCommand(resolveTool(tool), area, ["--version"]), AbortSignal.timeout(10_000));
      const report = result.stdout.trim();
      if (result.exitCode !== 0 || result.interrupted || !installedVersion.test(report) || !/\d+\.\d+/.test(report)) {
        throw new RunError("Tool version could not be verified");
      }
      return report;
    });
  }

  async function ask(busy: Set<ToolId>, id: ToolId, tool: ToolConfig, member: PanelMember, question: string,
    signal: AbortSignal, reader = false): Promise<CallResult> {
    if (busy.has(id)) throw new RunError("Concurrent call for the same panel tool");
    busy.add(id);
    let invoked = false;
    let result: CallResult | undefined;
    try {
      return await withArea(area => withAuth(id, tool, area, signal, async (resolved, authTargets) => {
        signal.throwIfAborted();
        const command = reader ? claudeReaderCommand(resolved, area, question, authTargets)
          : toolCommand(id, resolved, area, question, false, authTargets);
        const child = run(command, signal);
        invoked = true;
        result = parseOutput(reader ? claudeReader : ADAPTERS[id], member, await child);
        if (reader && result.kind === "answer" && result.answer.reportedModel !== member.model) {
          result = { kind: "error", code: "model-mismatch", dispatched: result.dispatched, metadata: result.metadata };
        }
        return result;
      }));
    } catch (error) {
      if (result?.kind === "error" && result.code === "forbidden-tool") return result;
      if (error instanceof SignedOut) return { kind: "unavailable", code: "signed-out", dispatched: false };
      return invoked && !(error instanceof Unlaunched) ? { kind: "uncertain", code: "launch-failed", dispatched: result?.dispatched ?? false, metadata: result?.metadata }
        : { kind: "unavailable", code: "tool-unverified", dispatched: false };
    } finally { busy.delete(id); }
  }

  function provider(tools: Partial<Record<ToolId, ToolConfig>>): ModelProvider {
    const busy = new Set<ToolId>();
    return { async ask(member, question, signal) {
      const id = member.id as ToolId;
      const tool = isToolId(id) && tools[id];
      if (!tool || member.model !== PINS[id].model) return { kind: "unavailable", code: "tool-unverified", dispatched: false };
      return ask(busy, id, tool, member, question, signal);
    } };
  }

  function readerProvider(tool: ToolConfig): ModelProvider {
    const busy = new Set<ToolId>();
    // reader-1 uses the panel's Claude binding. Own-config keeps the account's sign-in accessible while
    // blocking external volumes. Safe mode, no tools and no MCP servers limit Claude Code itself.
    return { async ask(member, question, signal) {
      if (member.id !== CLAUDE_READER_MEMBER.id || member.model !== CLAUDE_READER_MEMBER.model
        || member.route !== CLAUDE_READER_MEMBER.route) {
        return { kind: "unavailable", code: "tool-unverified", dispatched: false };
      }
      return ask(busy, "claude", tool, CLAUDE_READER_MEMBER, question, signal, true);
    } };
  }

  return { fingerprint, probe, provider, readerProvider, recoverBindings, version };
}

export type PanelRunner = ReturnType<typeof panelRunner>;
