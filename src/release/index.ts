import { join, relative, resolve, sep } from "node:path";
import { RunError } from "../core/errors";
import { publicationOrigin } from "../core/public-origin";

export class ReleaseError extends RunError {}

interface ReleaseConfig {
  root: string;
  home: string;
  bun: string;
  env: Readonly<Record<string, string | undefined>>;
  scheduled?: boolean;
}

interface Command {
  args: string[];
  cwd: string;
  env: Record<string, string | undefined>;
  timeoutMs?: number;
  capture?: boolean;
}

export interface ReleaseWorkspace {
  project: string;
  output: string;
  input: string;
  candidate: string;
  link: string;
}

export type ExportFile = { path: string; size: number; sha1: string; sha256: string };
export type Manifest = { files: ExportFile[]; live: Map<string, string>; projectId: string; teamId?: string };

export interface ReleasePorts {
  withLock<T>(directory: string, work: () => Promise<T>): Promise<T>;
  lockBusy(error: unknown): boolean;
  workspace<T>(root: string, deploy: string, protectedPaths: string[],
    work: (workspace: ReleaseWorkspace) => Promise<T>): Promise<T>;
  snapshot(data: string, state: string, input: string): {
    roundId: string; origin: string; data: string; files: string[];
    validate(): void;
    verify(output: string, hashes: ReadonlyMap<string, ExportFile>): Promise<void>;
  };
  run(command: Command): Promise<string>;
  which(command: string, path: string, cwd: string): string | null;
  hasSite(root: string): boolean;
  stage(workspace: ReleaseWorkspace, roundId: string, files: string[], origin: string): Manifest;
  rescan(candidate: string, files: ReadonlyMap<string, ExportFile>, state: string): void;
  fetchHash(url: string): Promise<string | null>;
  sleep(ms: number): Promise<void>;
  now(): Date;
  log(line: string): void;
}

export function within(parent: string, child: string): boolean {
  const suffix = relative(parent, child);
  return suffix !== ".." && !suffix.startsWith(".." + sep);
}

function deploymentId(value: unknown): value is string {
  return typeof value === "string" && /^dpl_[A-Za-z0-9]+$/.test(value);
}

type FileNode = { name: string; type: string; uid?: string; children?: FileNode[] };

function checkServerFiles(value: unknown, files: ExportFile[]): void {
  const expected = new Map(files.map(file => [file.path, file.sha1]));
  const mismatch = () => new ReleaseError("Vercel candidate files differ from the verified export");
  function visit(nodes: FileNode[], prefix: string) {
    for (const node of nodes) {
      if (typeof node?.name !== "string" || !node.name || /[\\/]/.test(node.name) || [".", ".."].includes(node.name)) throw mismatch();
      const path = prefix + node.name;
      if (node.type === "directory" && Array.isArray(node.children)) visit(node.children, path + "/");
      else if (node.type !== "file" || !expected.has(path) || expected.get(path) !== node.uid) throw mismatch();
      else expected.delete(path);
    }
  }
  if (!Array.isArray(value) || value.length !== 1 || value[0]?.name !== "src" || value[0].type !== "directory"
    || !Array.isArray(value[0].children)) throw mismatch();
  visit(value[0].children, "");
  if (expected.size) throw mismatch();
}

async function deployCandidate(ports: ReleasePorts, command: Command, manifest: Manifest, origin: string,
  beforePromote: () => void, log: (step: string, result: string) => void) {
  const cli = (args: string[], timeoutMs = command.timeoutMs) => ports.run({ ...command, timeoutMs, args: [...command.args, ...args] });
  const api = async <T>(endpoint: string, timeoutMs?: number): Promise<T> => JSON.parse(await cli(["api", endpoint +
    (manifest.teamId ? `?teamId=${manifest.teamId}` : "")], timeoutMs)) as T;
  const submitted = JSON.parse(await cli(["deploy", "--prod", "--skip-domain", "--yes", "--format", "json"]));
  const candidate = submitted?.deployment?.id ?? submitted?.id;
  if (!deploymentId(candidate)) throw new ReleaseError("Vercel did not return a deployment ID");
  for (let poll = 0; ; poll++) {
    const detail: { id: string; readyState: string; target: string } = await api(`/v13/deployments/${candidate}`);
    if (detail.id !== candidate || detail.target !== "production" || ["ERROR", "CANCELED", "BLOCKED"].includes(detail.readyState)) {
      throw new ReleaseError("Vercel candidate failed or is outside the production target");
    }
    if (detail.readyState === "READY") break;
    if (poll === 23) throw new ReleaseError("Vercel candidate did not become ready");
    await ports.sleep(5_000);
  }
  checkServerFiles(await api(`/v6/deployments/${candidate}/files`), manifest.files);
  log("candidate", "server file manifest matched");

  const alias = async (timeoutMs?: number) => {
    const value = await api<{ deploymentId: string; projectId: string }>(`/v4/aliases/${new URL(origin).hostname}`, timeoutMs);
    if (value.projectId !== manifest.projectId || !deploymentId(value.deploymentId)) {
      throw new ReleaseError("Could not identify the production deployment");
    }
    return value.deploymentId;
  };
  const previous = await alias();
  beforePromote();
  try {
    await cli(["promote", candidate, "--yes"]);
    log("promote", "promotion accepted");
  } catch {
    log("promote", "command failed, checking the production alias");
    let current: string | undefined;
    // A previous alias can persist while the submitted promotion is still in flight.
    for (let poll = 0; poll < 18; poll++) {
      if (poll) await ports.sleep(5_000);
      current = await alias(5_000).catch(() => undefined);
      if (current === candidate) break;
    }
    if (current !== candidate) {
      throw new ReleaseError(current === previous ? "Production still points to the previous deployment" :
        current ? "Production points to another deployment" : "Could not confirm the production alias after promotion failed");
    }
    log("promote", "production alias switched to the candidate after the command failed");
  }
  try {
    for (let poll = 0; poll < 6; poll++) {
      if (poll) await ports.sleep(20_000);
      try {
        if ((await Promise.all([...manifest.live].map(async ([path, hash]) => await ports.fetchHash(origin + path) === hash))).every(Boolean)) return;
      } catch { /* Wait for the production alias to converge. */ }
    }
    throw new ReleaseError("Production bytes did not match the candidate");
  } catch (error) {
    if (await alias() === candidate) {
      await cli(["promote", previous, "--yes"]);
      if (await alias() !== previous) throw new ReleaseError("Could not confirm production rollback");
      log("rollback", "previous production restored");
    }
    throw error;
  }
}

export async function runRelease({ root, home, bun, env, scheduled = false }: ReleaseConfig, ports: ReleasePorts): Promise<boolean> {
  const defaultState = join(home, ".local", "state", "stonks-index");
  const data = resolve(root, env.STONKS_DATA_DIR || "data");
  const state = env.STONKS_STATE_DIR ? resolve(root, env.STONKS_STATE_DIR) : defaultState;
  const log = (step: string, result: string) => ports.log(`${ports.now().toISOString()} release ${step} ${result}`);
  let step = "preflight";
  function checkWindow() {
    const time = ports.now();
    const minutes = time.getUTCHours() * 60 + time.getUTCMinutes();
    if (!scheduled && minutes >= 830 && minutes < 880) throw new ReleaseError("Manual releases are closed from 13:50 to 14:40 UTC for collection");
  }
  try {
    const path = env.PATH ?? "";
    const node = ports.which("node", path, root);
    const npx = ports.which("npx", path, root);
    const site = env.STONKS_RELEASE_SITE_UNAVAILABLE !== "1" && ports.hasSite(root);
    if (!node || !npx || !site) {
      const missing = [!node && "node", !npx && "npx", !site && "site/"].filter(Boolean);
      throw new ReleaseError(`Missing release prerequisites: ${missing.join(", ")}`);
    }
    checkWindow();
    step = "lock";
    for (let wait = 0; ; wait++) {
      try {
        await ports.withLock(join(defaultState, "release-lock"), async () => {
          step = "workspace";
          const origin = publicationOrigin(env.STONKS_SITE_ORIGIN);
          const commandEnv = { HOME: home, PATH: path, TMPDIR: env.TMPDIR,
            XDG_DATA_HOME: env.XDG_DATA_HOME, XDG_CONFIG_HOME: env.XDG_CONFIG_HOME };
          const deploy = resolve(root, env.STONKS_DEPLOY_DIR || join(home, ".local", "share", "stonks-index", "deploy"));
          await ports.workspace(root, deploy, [defaultState, state, data], async workspace => {
            step = "read";
            checkWindow();
            const snapshot = await ports.withLock(state, async () => ports.snapshot(data, state, workspace.input));
            const publishedOrigin = publicationOrigin(snapshot.origin);
            if (publishedOrigin !== origin) throw new ReleaseError(`Publication origin ${publishedOrigin} differs from release origin ${origin}`);
            snapshot.validate();
            step = "build";
            await ports.run({ args: [bun, "run", "site:build"], cwd: root, env: { ...commandEnv,
              STONKS_SITE_ORIGIN: origin, STONKS_SITE_DATA_DIR: snapshot.data, STONKS_BUILD_SITE_DIR: workspace.project,
              NEXT_TELEMETRY_DISABLED: "1", NEXT_IGNORE_INCORRECT_LOCKFILE: "1" } });
            step = "scan";
            const historyRoot = env.STONKS_RELEASE_SOURCE ? resolve(root, env.STONKS_RELEASE_SOURCE) : root;
            const scanner = historyRoot === root ? "scripts/secret-scan.ts" : join(root, "scripts/secret-scan.ts");
            await ports.run({ args: [bun, scanner, "release", "--history-only"], cwd: historyRoot, env: commandEnv });
            const manifest = ports.stage(workspace, snapshot.roundId, snapshot.files, origin);
            const hashes = new Map(manifest.files.map(file => [file.path, file]));
            step = "proof";
            await snapshot.verify(workspace.candidate, hashes);
            if (env.STONKS_RELEASE_DRY_RUN !== "1") {
              step = "deploy";
              // The launch agent may be unable to open the user's cache on a removable volume.
              const cliEnv = scheduled ? { ...commandEnv, npm_config_cache: join(defaultState, "npm-cache") } : commandEnv;
              await deployCandidate(ports, { args: [npx, "-y", "vercel@62.7.0"], cwd: workspace.candidate,
                env: cliEnv, timeoutMs: 300_000, capture: true }, manifest, origin,
                () => ports.rescan(workspace.candidate, hashes, state), log);
            }
            log("done", `round ${snapshot.roundId} ${env.STONKS_RELEASE_DRY_RUN === "1" ? "verified in dry run" : "served"}`);
          });
        });
        return true;
      } catch (error) {
        if (!scheduled || step !== "lock" || !ports.lockBusy(error) || wait >= 120) throw error;
        if (!wait) log("lock", "waiting for the previous release");
        await ports.sleep(10_000);
      }
    }
  } catch (error) {
    log(step, `failed — ${error instanceof RunError ? error.message : "operation could not complete"}`);
    return false;
  }
}
