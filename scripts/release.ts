import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { releaseMarkerScan, snapshotRelease } from "../src/cli/release-proof";
import { ReleaseError, runRelease } from "../src/release";
import type { ExportFile, ReleasePorts, ReleaseWorkspace } from "../src/release";
import { RunError, WriterLockBusy, withWriterLock, writerLockContext } from "../src/storage";
import { staticPublicFiles, withReleaseWorkspace } from "./release-workspace";
import { inspectBrowserExport } from "./secret-scan";

const root = resolve(import.meta.dir, "..");
const nextOutput = /^(?:(?:404|_not-found|assets(?:\/[a-z0-9][a-z0-9_-]*)?|data|feed|house|method|minds|proof|record|snapshot|visibility)\/)?(?:index\.(?:html|txt)|opengraph-image|__next\.[a-zA-Z0-9.$_-]+\.txt)$|^404\.html$|^_next\/static\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9._-]+\.(?:js|css|woff2)$/;
// Per-token and full-answer files the site build writes beside the export for on-demand loading.
const detailOutput = /^(?:token-details\/\d{4}-\d{2}-\d{2}\/[a-z0-9][a-z0-9_-]*|answer-text\/\d{4}-\d{2}-\d{2}(?:\/[a-z0-9][a-z0-9_-]*)+)\.json$/;
const binaryExport = /\.(?:mp4|woff2)$|(?:^|\/)opengraph-image$/;

function productionFiles(roundId: string, origin: string, home: string, files: ExportFile[]) {
  const hashes = new Map(files.map(file => [file.path, file.sha256]));
  const live = new Map<string, string>();
  const add = (path: string, file = decodeURIComponent(path.split("?")[0]!.slice(1))) => {
    const hash = hashes.get(file);
    if (!hash) throw new ReleaseError("Site export is missing a required production file");
    live.set(path, hash);
  };
  for (const route of ["/", "/proof/", "/record/", "/visibility/"]) add(route, route.slice(1) + "index.html");
  for (const path of ["/release-id.json", "/home.json", "/record.json", "/feed.json",
    `/proof-files/proofs/${roundId}.json`, `/proof-files/rounds/${roundId}.answers.json`]) add(path);
  const selectors = {
    'link[rel=stylesheet], link[rel=preload], link[rel=modulepreload], link[rel=icon], link[rel=alternate]': "href",
    "script[src], img[src], source[src], video[src], audio[src], track[src]": "src",
    "img[srcset], source[srcset]": "srcset",
    "video[poster]": "poster",
    'meta[property="og:image"], meta[name="twitter:image"]': "content",
  };
  const rewriter = new HTMLRewriter();
  for (const [selector, attribute] of Object.entries(selectors)) {
    rewriter.on(selector, { element(element) {
      const value = element.getAttribute(attribute);
      if (!value) return;
      const references = attribute === "srcset" ? value.split(",").map(entry => entry.trim().split(/\s/)[0]!) : [value];
      for (const reference of references) {
        const url = URL.parse(reference, origin + "/");
        if (url?.origin === origin) add(url.pathname + url.search);
      }
    } });
  }
  rewriter.transform(home);
  return live;
}

function stageExport({ output, candidate, link }: ReleaseWorkspace, roundId: string, expected: string[], origin: string) {
  const required = new Set([...staticPublicFiles, ...expected, "llms.txt"]);
  const files: ExportFile[] = [];
  let home = "";
  const write = (path: string, bytes: Buffer) => {
    const destination = join(candidate, path);
    mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
    writeFileSync(destination, bytes, { flag: "wx", mode: 0o600 });
    files.push({ path, size: bytes.length, sha1: new Bun.CryptoHasher("sha1").update(bytes).digest("hex"),
      sha256: Bun.SHA256.hash(bytes, "hex") });
  };
  try {
    inspectBrowserExport(output, (path, bytes) => {
      if (!required.delete(path) && !nextOutput.test(path) && !detailOutput.test(path)) throw new ReleaseError("Site export contains an unexpected file");
      if (path === "index.html") home = bytes.toString("utf8");
      write(path, bytes);
    });
  } catch (error) {
    throw error instanceof ReleaseError ? error : new ReleaseError("Site export failed the secret scan");
  }
  if (required.size) throw new ReleaseError("Site export is missing a required file");
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const id = Bun.SHA256.hash(JSON.stringify(files), "hex");
  write("release-id.json", Buffer.from(JSON.stringify({ roundId, exportSha256: id }) + "\n"));
  const live = productionFiles(roundId, origin, home, files);
  const { projectId, orgId } = JSON.parse(readFileSync(link, "utf8"));
  if (typeof projectId !== "string" || !/^prj_[A-Za-z0-9]+$/.test(projectId)) throw new ReleaseError("Invalid linked Vercel project");
  mkdirSync(join(candidate, ".vercel"), { mode: 0o700 });
  copyFileSync(link, join(candidate, ".vercel/project.json"));
  return { files, live, projectId, ...(typeof orgId === "string" && /^team_[A-Za-z0-9]+$/.test(orgId) && { teamId: orgId }) };
}

async function diagnosticTail(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let tail = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return (tail + decoder.decode()).slice(-4096).trim();
    tail = (tail + decoder.decode(value, { stream: true })).slice(-4096);
  }
}

async function runCommand({ args, cwd, env, timeoutMs, capture }: Parameters<ReleasePorts["run"]>[0]): Promise<string> {
  const child = Bun.spawn(args, { cwd, env, detached: timeoutMs !== undefined,
    stdio: ["ignore", capture ? "pipe" : "ignore", capture ? "pipe" : "inherit", writerLockContext()?.fd ?? "ignore"] });
  let timedOut = false;
  const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
    timedOut = true;
    try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
  }, timeoutMs);
  try {
    const [code, output, diagnostics] = await Promise.all([child.exited,
      capture ? new Response(child.stdout).text() : "", child.stderr ? diagnosticTail(child.stderr) : ""]);
    if ((timedOut || code !== 0) && diagnostics) console.error(`Vercel CLI (last stderr):\n${diagnostics}`);
    if (timedOut && timeoutMs !== undefined) throw new ReleaseError(`Command timed out after ${timeoutMs / 1_000} seconds`);
    if (code !== 0) throw new ReleaseError(`Command exited with status ${code}`);
    return output;
  } finally { clearTimeout(timer); }
}

export const releasePorts: ReleasePorts = {
  withLock: withWriterLock,
  lockBusy: error => error instanceof WriterLockBusy,
  snapshot: snapshotRelease,
  run: runCommand,
  which: (command, PATH, cwd) => Bun.which(command, { PATH, cwd }),
  hasSite: root => statSync(join(root, "site"), { throwIfNoEntry: false })?.isDirectory() ?? false,
  workspace: withReleaseWorkspace,
  stage: stageExport,
  rescan(candidate, files, state) {
    const hasMarker = releaseMarkerScan(state);
    let seen = 0;
    try {
      inspectBrowserExport(candidate, (path, bytes) => {
        if (Bun.SHA256.hash(bytes, "hex") !== files.get(path)?.sha256) throw new ReleaseError("Staged export changed after upload");
        if (!binaryExport.test(path) && hasMarker(bytes.toString("utf8"))) throw new ReleaseError("Staged export needs a privacy check");
        seen++;
      }, true);
    } catch (error) {
      throw error instanceof ReleaseError ? error : new ReleaseError("Staged export failed the secret scan");
    }
    if (seen !== files.size) throw new ReleaseError("Staged export changed after upload");
  },
  async fetchHash(url) {
    const response = await fetch(url, { redirect: "error", headers: { "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(15_000) });
    if (response.ok) return Bun.SHA256.hash(await response.arrayBuffer(), "hex");
    await response.body?.cancel();
    return null;
  },
  sleep: Bun.sleep,
  now: () => new Date(),
  log: console.log,
};

if (import.meta.main) {
  const args = process.argv.slice(2).filter(arg => arg !== "--");
  if (args.length > 1 || (args[0] !== undefined && args[0] !== "--scheduled")) {
    console.error(new RunError("Usage: bun run release [-- --scheduled]").message);
    process.exitCode = 1;
  } else {
    const ok = await runRelease({ root, home: homedir(), bun: process.execPath, env: process.env,
      scheduled: args[0] === "--scheduled" }, releasePorts);
    if (!ok) process.exitCode = 1;
  }
}
