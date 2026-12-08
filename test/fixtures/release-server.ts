import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { ReleasePorts } from "../../src/release";

export const projectId = "prj_Fixture";
export const candidateId = "dpl_FixtureCandidate";
export const previousId = "dpl_FixturePrevious";

type FileNode = { name: string; type: "file"; uid: string } | { name: string; type: "directory"; children: FileNode[] };

export function releaseServer({ omit, timeout, stale, delayReady }: {
  omit?: string; timeout?: boolean; stale?: string; delayReady?: boolean;
} = {}) {
  let alias = previousId;
  let reads = 0;
  let tree: FileNode[] = [];
  const uploaded = new Map<string, Buffer>();
  const commands: string[][] = [];
  function readTree(cwd: string, dir = ""): FileNode[] {
    return readdirSync(join(cwd, dir), { withFileTypes: true }).filter(entry => entry.name !== ".vercel").flatMap(entry => {
      const path = join(dir, entry.name);
      if (path === omit) return [];
      if (entry.isDirectory()) return [{ name: entry.name, type: "directory", children: readTree(cwd, path) } as FileNode];
      const bytes = readFileSync(join(cwd, path));
      uploaded.set(path, bytes);
      return [{ name: entry.name, type: "file", uid: new Bun.CryptoHasher("sha1").update(bytes).digest("hex") } as FileNode];
    });
  }
  return { uploaded, commands, alias: () => alias, switchAlias(id: string) { alias = id; },
    async run({ args, cwd }: Parameters<ReleasePorts["run"]>[0]) {
      const operation = args.slice(3);
      commands.push(operation);
      if (operation[0] === "deploy") {
        tree = [{ name: "src", type: "directory", children: readTree(cwd) }];
        if (timeout) throw new Error("fixture timeout after submission");
        const deployment = { id: candidateId };
        return JSON.stringify(delayReady ? { status: "ok", deployment } : deployment);
      }
      if (operation[0] === "promote") { alias = operation[1]!; return ""; }
      const { pathname } = new URL(operation[1]!, "https://api.example.invalid");
      if (pathname === `/v13/deployments/${candidateId}`) return JSON.stringify({ id: candidateId,
        target: "production", readyState: delayReady && reads++ === 0 ? "BUILDING" : "READY" });
      if (pathname === `/v6/deployments/${candidateId}/files`) return JSON.stringify(tree);
      if (pathname.startsWith("/v4/aliases/")) return JSON.stringify({ deploymentId: alias, projectId });
      throw new Error("Unexpected Vercel command");
    },
    async fetchHash(url: string) {
      const { pathname } = new URL(url);
      if (alias !== candidateId) return null;
      if (pathname === stale) return pathname === "/record.json" ? "0".repeat(64) : null;
      const bytes = uploaded.get(pathname.slice(1) + (pathname.endsWith("/") ? "index.html" : ""));
      return bytes ? Bun.SHA256.hash(bytes, "hex") : null;
    },
  };
}
