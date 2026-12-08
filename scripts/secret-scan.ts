import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import reviewedHistory from "./secret-scan-reviewed.json";

const marker = "STONKS_" + "SECRET_SCAN_TEST_MARKER_";
const patterns = [
  ["test-marker", new RegExp(marker + "[A-Z0-9]+")],
  ["private-key", /-{5}BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-{5}/],
  ["api-token", /\b(?:sk-or-v1-|sk-proj-|sk-ant-|sk-live-|CG-|xai-|gh[pousr]_|github_pat_|AKIA|AIza)[A-Za-z0-9_-]{16,}/],
  ["dotenv-value", /^\s*(?:export\s+)?(?:[A-Z0-9_]*(?:API_KEY|PRIVATE_KEY|SECRET|ACCESS_TOKEN|AUTH_TOKEN|PASSWORD))\s*=\s*['"]?[A-Za-z\d][^\s'"#]{7,}/m],
  ["json-credential", /"(?:apiKey|accessToken|privateKey|clientSecret)"\s*:\s*"[A-Za-z\d][^"\s]{11,}"/],
  ["oauth-token", /"(?:access_token|refresh_token|id_token)"\s*:\s*"\s*[^"\s]/],
  ["credentialed-url", /https?:\/\/[^\s<>"'\/@:]+:[^\s<>"'\/@]+@/i],
] as const;
// Local path rules read the text with web URLs removed: a URL path such as /news/home/<id>/ is not a machine path.
const webUrl = /https?:\/\/[^\s<>"'`\\]+/gi;
const localPathPatterns = [
  ["machine-home-path", /(?:\/home\/|\/Users\/)[a-zA-Z0-9._-]+\//],
] as const;
const bundleOnly = /\b(?:OPENROUTER_API_KEY|COINGECKO_(?:DEMO_|PRO_)?API_KEY|SOLANA_(?:PRIVATE_KEY|KEYPAIR)|STONKS_STATE_DIR)\b|(?:openrouter|coingecko)\/key\b|openrouter\.ai\/api\/|(?:pro-)?api\.coingecko\.com\//;
const forbiddenPath = /(?:^|\/)(?:\.env(?:$|\/|\.(?!example(?:$|\/)))|\.stonks(?:\/|$)|signers\/|.*\.market\.json$|research\/pilot\/(?:raw\/|[^/]+\.json$))/;
const privateReplay = /["']?\bschema["']?\s*:\s*["']stonks-index\/private-pilot(?:-market)?\/1["']/;
const diagnosticPath = /^(?:journal|market|onchain|scores|readings|staged|capacity|preflight|remeasure)(?:\/|$)|(?:^|\/)(?:\.vercel|method-events|panel-bindings|preflight-rechecks|admission-trials|quarantine|needs-lead)(?:\/|$)|(?:^|\/)(?:privacy-markers\.json|panel\.json|round-zero\.json|writer\.lock|\.publication\.json)$/;
const diagnosticSchema = /"schema"\s*:\s*"stonks-index\/(?:market|onchain-coverage|scores|private-[^/"]+)\/\d+"|"version"\s*:\s*"reader-1"|"code"\s*:\s*"sign-in-release-blocked"/;
const pilotRound = /"round_id"\s*:\s*"pilot-\d{4}-\d{2}-\d{2}"/;
const pilotAnswers = /"answers"\s*:\s*\[/;
const decoder = new TextDecoder();
let findings = 0;

function hit(rule: string): void {
  // Avoid echoing blob contents or filenames, including deliberately crafted paths.
  console.error(`Secret scan blocked content (${rule})`);
  findings++;
}

function scan(contents: Uint8Array, path?: string, bundle = false): void {
  if (path && forbiddenPath.test(path)) hit("private-path");
  const text = decoder.decode(contents);
  if (path?.endsWith(".env.example") && !text.split(/\r?\n/).every(line => line === "" || /^[A-Z][A-Z0-9_]*=$/.test(line))) {
    hit("non-placeholder-example");
  }
  for (const [label, pattern] of patterns) if (pattern.test(text)) hit(label);
  const localText = text.replace(webUrl, " ");
  for (const [label, pattern] of localPathPatterns) if (pattern.test(localText)) hit(label);
  if (privateReplay.test(text) && (bundle || path?.endsWith(".json"))) hit("private-pilot-schema");
  if ((bundle || /\.(?:json|html)$/.test(path ?? "")) && pilotRound.test(text) && pilotAnswers.test(text)) {
    hit("private-pilot-round");
  }
  if (bundle && bundleOnly.test(text)) hit("runner-config-in-browser");
  if (bundle && diagnosticSchema.test(text)) hit("private-diagnostic-schema");
}

function git(args: string[], stdin?: Uint8Array): Uint8Array {
  const result = Bun.spawnSync(["git", "--no-replace-objects", ...args], {
    env: { ...process.env, GIT_NO_LAZY_FETCH: "1" }, stdin, stderr: "pipe",
  });
  if (result.exitCode !== 0) throw new Error("Unable to read Git scan input");
  return result.stdout;
}

function staged(): void {
  const paths = decoder.decode(git(["diff", "--cached", "--no-renames", "--name-only", "--diff-filter=AMT", "-z"]));
  for (const path of paths.split("\0").filter(Boolean)) scan(git(["show", ":" + path]), path);
}

function history(): void {
  const objects = decoder.decode(git(["rev-list", "--all", "HEAD", "--objects"])).trim().split("\n");
  const paths = new Map<string, string>();
  for (const line of objects) {
    const split = line.indexOf(" ");
    const oid = split < 0 ? line : line.slice(0, split);
    const path = split < 0 ? "" : line.slice(split + 1);
    if (!/^[\da-f]{40,64}$/.test(oid)) throw new Error("Invalid Git object list");
    paths.set(oid, path);
  }
  const encoder = new TextEncoder();
  const ids = [...paths.keys()];
  for (let offset = 0; offset < ids.length; offset += 64) {
    const batch = ids.slice(offset, offset + 64);
    const contents = git(["cat-file", "--batch"], encoder.encode(batch.join("\n") + "\n"));
    let position = 0;
    for (const oid of batch) {
      const headerEnd = contents.indexOf(10, position);
      if (headerEnd < 0) throw new Error("Incomplete Git object stream");
      const [id, type, length] = decoder.decode(contents.subarray(position, headerEnd)).split(" ");
      const size = Number(length);
      const end = headerEnd + 1 + size;
      if (id !== oid || !Number.isSafeInteger(size) || size < 0 || contents[end] !== 10) throw new Error("Invalid Git object stream");
      const reviewed = type === "blob" && Object.hasOwn(reviewedHistory, oid);
      if (!reviewed && (type === "blob" || type === "commit")) {
        scan(contents.subarray(headerEnd + 1, end), paths.get(oid));
      }
      position = end + 1;
    }
  }

  // A blob may have been used under several names. Inspect each historical tree's paths as well.
  const commits = decoder.decode(git(["rev-list", "--all", "HEAD"])).trim().split("\n");
  for (const commit of commits) {
    const names = decoder.decode(git(["ls-tree", "-r", "-z", "--name-only", commit]));
    if (names.split("\0").some(path => forbiddenPath.test(path))) hit("private-historical-path");
  }
}

function scanBundle(directory: string, inspect?: (path: string, bytes: Buffer) => void, prefix = "", linked = false): number {
  let files = 0;
  for (const entry of readdirSync(join(directory, prefix), { withFileTypes: true })) {
    const path = join(prefix, entry.name);
    // The deploy CLI reads its own linkage here and excludes it from the upload.
    if (linked && path === ".vercel" && entry.isDirectory()) continue;
    if (diagnosticPath.test(path)) hit("private-diagnostic-path");
    if (entry.isDirectory()) files += scanBundle(directory, inspect, path);
    else if (entry.isFile()) {
      const file = join(directory, path);
      const bytes = readFileSync(file);
      scan(bytes, file, true);
      inspect?.(path, bytes);
      files++;
    }
    else hit("non-regular-bundle-file");
  }
  return files;
}

export function inspectBrowserExport(directory: string, inspect: (path: string, bytes: Buffer) => void, linked = false): void {
  const before = findings;
  if (!scanBundle(directory, inspect, "", linked) || findings !== before) throw new Error("Export failed the secret scan");
}

if (import.meta.main) {
  const [mode, input, ...extra] = process.argv.slice(2);
  try {
    if (mode === "staged" && input === undefined) staged();
    else if (mode === "release" && input && !extra.length) {
      history();
      if (input !== "--history-only" && !scanBundle(realpathSync(input))) throw new Error("Export contains no files");
    } else throw new Error("Usage: secret-scan.ts staged | release <browser-export-directory|--history-only>");
    if (findings) process.exitCode = 1;
    else console.log(`Secret scan passed (${mode === "staged" ? mode : input === "--history-only" ? "history" : "history and bundle"})`);
  } catch {
    console.error("Secret scan could not complete its input");
    process.exitCode = 1;
  }
}
