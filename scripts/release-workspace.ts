import { copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { ReleaseError, within } from "../src/release";
import type { ReleaseWorkspace } from "../src/release";

export const staticPublicFiles = ["vercel.json", "demo/stonks-index-demo.mp4"];
const generatedPublic = new Set(["proof-files", "daily-cards", "badges", "feed.json", "feed.xml", "home.json", "assets.json",
  "minds.json", "record.json", "snapshot.json", "visibility.json", "token-details", "answer-text", "picks.csv", "coverage.csv",
  "llms.txt"]);

function physicalPath(path: string): string {
  try { return realpathSync(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return join(physicalPath(dirname(path)), basename(path));
  }
}

export async function withReleaseWorkspace<T>(root: string, deploy: string, protectedPaths: string[],
  work: (workspace: ReleaseWorkspace) => Promise<T>): Promise<T> {
  const target = physicalPath(deploy);
  for (const directory of protectedPaths.map(physicalPath)) {
    if (within(directory, target) || within(target, directory)) {
      throw new ReleaseError("Deploy folder must be separate from private state and publication data");
    }
  }
  if (within(target, realpathSync(root)) || within(physicalPath(join(root, "site")), target)) {
    throw new ReleaseError("Deploy folder must be separate from the checkout root and site build");
  }
  const link = join(target, ".vercel", "project.json");
  if (!lstatSync(dirname(link), { throwIfNoEntry: false })?.isDirectory() || !lstatSync(link, { throwIfNoEntry: false })?.isFile()) {
    throw new ReleaseError("Deploy folder must contain .vercel/project.json");
  }

  const workspace = mkdtempSync(join(root, ".release-build-"));
  try {
    const source = join(root, "site");
    const project = join(workspace, "site");
    mkdirSync(project);
    for (const name of ["app", "fonts", "lib", "scripts", "next.config.ts", "tsconfig.json"]) {
      cpSync(join(source, name), join(project, name), { recursive: true });
    }
    cpSync(join(root, "tsconfig.json"), join(workspace, "tsconfig.json"));
    cpSync(join(root, "src"), join(workspace, "src"), { recursive: true });
    mkdirSync(join(workspace, "design"));
    cpSync(join(root, "design", "fonts"), join(workspace, "design", "fonts"), { recursive: true });
    const publicSource = join(source, "public");
    for (const name of readdirSync(publicSource)) {
      if (generatedPublic.has(name)) continue;
      if (name === "demo" && lstatSync(join(publicSource, name)).isDirectory()
        && readdirSync(join(publicSource, name)).every(file => staticPublicFiles.includes(`demo/${file}`))) continue;
      if (!staticPublicFiles.includes(name)) throw new ReleaseError("Unexpected static input in site/public");
    }
    for (const file of staticPublicFiles) {
      const original = join(publicSource, file);
      if (!lstatSync(original).isFile()) throw new ReleaseError("Static input must be a regular file");
      const destination = join(project, "public", file);
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(original, destination);
    }
    return await work({ project, output: join(project, "out"), input: join(workspace, "input"),
      candidate: join(workspace, "candidate"), link });
  } finally { rmSync(workspace, { recursive: true, force: true }); }
}
