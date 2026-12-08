import { dirname, isAbsolute, join, resolve } from "node:path";
import { RunError } from "../core/errors";
import { claude, claudeReader } from "./adapters/claude";
import { codex } from "./adapters/codex";
import { gemini } from "./adapters/gemini";
import { grok } from "./adapters/grok";
import { CLAUDE_READER_MEMBER, isToolId, requestModel } from "./catalog";
import type { ToolId } from "./catalog";

export const ADAPTERS = { claude, gpt: codex, gemini, grok };

export function allowsUnreportedModel(id: string): boolean {
  return isToolId(id) && ADAPTERS[id].reportsModel === false;
}

export interface ToolConfig {
  executable: string;
  install: string;
  startupExecutables?: string[];
  authHook?: string;
  authPaths?: string[];
  authVerifiedAt: string;
  sandbox: boolean;
  ownConfig?: boolean;
}

export interface CallArea {
  root: string;
  home: string;
  cwd: string;
  temporary: string;
}

interface SandboxOptions {
  control?: boolean;
  authTargets?: readonly string[];
}

const quote = (path: string) => JSON.stringify(resolve(path));
const deniedRoots = ["/Users", "/Volumes", "/private/tmp", "/private/var/folders"];
const subpath = (path: string) => `(subpath ${quote(path)})`;
const literal = (path: string) => `(literal ${quote(path)})`;
const denyVolumes = `(deny file-read* file-write* ${subpath("/Volumes")})`;

function ancestors(path: string): string[] {
  const directories: string[] = [];
  for (let directory = resolve(path); ; directory = dirname(directory)) {
    directories.push(directory);
    if (directory === "/") return directories.reverse();
  }
}

export function sandboxProfile(tool: ToolConfig, area: CallArea, { control, authTargets = [] }: SandboxOptions = {}): string {
  const callPaths = (control ? [area.root] : [area.home, area.cwd, area.temporary]).map(subpath);
  const files = [tool.executable, ...(tool.startupExecutables ?? []), ...authTargets].map(literal);
  const metadata = ancestors(area.root)
    .filter(path => deniedRoots.some(root => path === root || path.startsWith(root + "/")));
  return [
    "(version 1)",
    "(allow default)",
    `(deny file-read* file-write* ${deniedRoots.map(subpath).join(" ")})`,
    `(allow file-read* ${[...callPaths, subpath(tool.install), ...files].join(" ")})`,
    `(allow file-write* ${callPaths.join(" ")})`,
    ...(metadata.length ? [`(allow file-read-metadata ${metadata.map(literal).join(" ")})`] : []),
    ...(tool.ownConfig ? [denyVolumes] : []),
    "",
  ].join("\n");
}

function ownConfigProfile(): string {
  return ["(version 1)", "(allow default)", denyVolumes, ""].join("\n");
}

export function localPath(value: unknown): value is string {
  return typeof value === "string" && isAbsolute(value) && !/[\x00-\x1f\x7f]/.test(value);
}

export function collectorHome(): string {
  const home = process.env.HOME;
  if (!localPath(home)) throw new RunError("Claude ownConfig needs an absolute collector HOME");
  return home;
}

export function cleanEnvironment(tool: ToolConfig, area: CallArea): Record<string, string> {
  const directories = [dirname(tool.executable), ...(tool.startupExecutables ?? []).map(dirname), "/usr/bin", "/bin"];
  const env: Record<string, string> = {
    HOME: tool.ownConfig ? collectorHome() : area.home, TMPDIR: area.temporary, PATH: [...new Set(directories)].join(":"),
    // Claude Code keeps its own temp root under /tmp unless told otherwise, and the sandbox denies /tmp.
    CLAUDE_CODE_TMPDIR: area.temporary,
    LANG: "en_US.UTF-8", TZ: "UTC", TERM: "dumb", NO_COLOR: "1",
    XDG_CONFIG_HOME: join(area.home, ".config"), XDG_DATA_HOME: join(area.home, ".local/share"),
    XDG_CACHE_HOME: join(area.home, ".cache"), XDG_STATE_HOME: join(area.home, ".local/state"),
    ...(tool.ownConfig ? {} : { CLAUDE_CONFIG_DIR: join(area.home, ".claude") }), CODEX_HOME: join(area.home, ".codex"),
    GROK_HOME: join(area.home, ".grok"), GEMINI_CLI_HOME: area.home,
  };
  if (tool.ownConfig) {
    for (const name of ["USER", "LOGNAME"]) {
      const value = process.env[name];
      if (value && !/[^A-Za-z0-9._-]/.test(value)) env[name] = value;
    }
  }
  return env;
}

export function toolCommand(id: ToolId, tool: ToolConfig, area: CallArea, question: string, control = false,
  authTargets?: readonly string[]) {
  const args = ADAPTERS[id].args(requestModel(id), question, control);
  return wrapCommand(tool, area, args, { control, authTargets });
}

export function claudeReaderCommand(tool: ToolConfig, area: CallArea, prompt: string, authTargets: readonly string[]) {
  const args = claudeReader.args(CLAUDE_READER_MEMBER.model, prompt, false);
  return wrapCommand(tool, area, args, { authTargets });
}

export function wrapCommand(tool: ToolConfig, area: CallArea, args: string[], options: SandboxOptions = {}) {
  const bare = [tool.executable, ...args];
  const profile = tool.sandbox || (options.control && !tool.ownConfig)
    ? sandboxProfile(tool, area, options)
    : tool.ownConfig ? ownConfigProfile() : undefined;
  return {
    cmd: profile ? ["/usr/bin/sandbox-exec", "-p", profile, ...bare] : bare,
    cwd: area.cwd,
    env: cleanEnvironment(tool, area),
  };
}
