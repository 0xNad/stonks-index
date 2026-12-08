import { lstatSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const gitEnv = { ...process.env, GIT_NO_LAZY_FETCH: "1" };

function git(...args: string[]): string {
  const result = Bun.spawnSync(["git", ...args], { cwd: root, env: gitEnv, stderr: "inherit" });
  if (!result.success) throw new Error("Could not read the committed data from Git");
  return result.stdout.toString().trim();
}

async function buildFromHead() {
  const revision = git("rev-parse", "HEAD");
  const data = mkdtempSync(join(tmpdir(), "stonks-demo-"));
  try {
    const entries = git("ls-tree", "-r", revision, "--", "data");
    if (entries) {
      if (entries.split("\n").some(entry => !/^100(?:644|755) blob /.test(entry))) {
        throw new Error("Committed demo data must consist of regular files");
      }
      const archive = Bun.spawn(["git", "archive", "--format=tar", revision + ":data"], {
        cwd: root, env: gitEnv, stdout: "pipe", stderr: "inherit",
      });
      const extract = Bun.spawn(["tar", "-xf", "-", "-C", data], { stdin: archive.stdout, stderr: "inherit" });
      const results = await Promise.all([archive.exited, extract.exited]);
      if (results.some(code => code !== 0)) throw new Error("Could not extract the committed demo data");
    }

    const build = Bun.spawn([process.execPath, "run", "site:build"], {
      cwd: root,
      env: {
        ...process.env,
        STONKS_SITE_DATA_DIR: data,
        NEXT_TELEMETRY_DISABLED: "1",
        NEXT_IGNORE_INCORRECT_LOCKFILE: "1",
      },
      stdout: "inherit", stderr: "inherit",
    });
    const code = await build.exited;
    if (code !== 0) throw new Error(`Static site build failed (exit ${code})`);
  } finally {
    rmSync(data, { force: true, recursive: true });
  }
}

await buildFromHead();

const output = join(root, "site", "out");
const files = new Map(
  Array.from(new Bun.Glob("**/*").scanSync({ cwd: output, followSymlinks: false }))
    .filter(name => lstatSync(join(output, name)).isFile())
    .map(name => ["/" + name.replaceAll("\\", "/"), Bun.file(join(output, name))] as const),
);
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.PORT ?? 3000),
  fetch(request) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    const url = new URL(request.url);
    let path: string;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return new Response(null, { status: 400 });
    }
    const file = files.get(path.endsWith("/") ? path + "index.html" : path);
    if (file) {
      return new Response(request.method === "HEAD" ? null : file, {
        headers: { "Content-Type": file.type, "Content-Length": String(file.size) },
      });
    }
    if (!path.endsWith("/") && files.has(path + "/index.html")) {
      return new Response(null, { status: 308, headers: { Location: url.pathname + "/" + url.search } });
    }
    const fallback = files.get("/404.html") ?? files.get("/404/index.html");
    return new Response(request.method === "HEAD" ? null : fallback, {
      status: 404,
      headers: { "Content-Type": "text/html; charset=utf-8", "Content-Length": String(fallback?.size ?? 0) },
    });
  },
});

console.log(`Stonks Index demo at ${server.url}`);
