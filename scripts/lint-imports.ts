import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

const root = resolve(import.meta.dir, "..");
const code = /\.[cm]?[jt]sx?$/;
const errors: string[] = [];
const edges: Record<string, string[]> = {
  core: [],
  questions: ["core"],
  storage: ["core"],
  panel: ["core", "storage"],
  market: ["core"],
  guard: ["core"],
  rounds: ["core", "guard", "market", "panel", "proof", "questions", "storage"],
  proof: ["core", "storage"],
  reader: ["core", "guard", "panel", "proof", "storage"],
  readings: ["core", "reader", "market"],
  scores: ["core", "readings", "market"],
  publish: ["core"],
};
const solanaRead = "src/proof/adapters/solana-read";
const proofExport = "site/scripts/prepare-proofs.ts";
const homeExport = "site/lib/home-export.ts";
const publishRunner = "src/publish/index.ts";
const assetPublisher = "src/publish/asset.ts";
const badgePublisher = "src/publish/badges.ts";
const visibilityPublisher = "src/publish/visibility.ts";
const assetData = "site/lib/asset-data.ts";
const badgeData = "site/lib/badge-data.ts";
const visibilityData = "site/lib/visibility-data.ts";
const visibilityPage = "site/app/visibility/page.tsx";
const assetPage = "site/app/assets/[assetId]/page.tsx";
const homePage = "site/app/page.tsx";
const methodPage = "site/app/method/page.tsx";
const homeSubtitle = "src/core/home-subtitle.ts";
const roundSchedule = "src/core/round-schedule.ts";
const homeRecord = "site/lib/home-record.tsx";
const recordPage = "site/app/record/page.tsx";
const homeRead = "src/core/home-read.ts";
const assetRead = "src/core/asset-read.ts";
const homeReadUsers = [homePage, "site/lib/share-content.ts", "src/publish/feed.ts"];
const homeShareImage = "site/app/opengraph-image.tsx";
const visibilityShareImage = "site/app/visibility/opengraph-image.tsx";
const assetShareImage = "site/app/assets/[assetId]/opengraph-image.tsx";
const shareImage = "site/lib/share-image.tsx";
const buildData = "site/lib/build-data.ts";
const assetReaders = new Set(["site/app/assets/page.tsx", assetPage, assetShareImage, homePage, homeExport]);
const badgeReaders = [homeExport, visibilityPage, assetPage, assetShareImage];
const proofInterface = /^src\/proof(?:\/index)?(?:\.ts)?$/;
// This Next server-only loader reads the three published JSON files during prerendering.
const panelData = "site/lib/panel-data.ts";
const panelPublishers = /^src\/publish\/(?:minds|record|snapshot)(?:\.ts)?$/;
const publisherInputs: Record<string, RegExp> = {
  "src/publish/minds.ts": /^src\/readings(?:\/(?:index|comparison))?(?:\.ts)?$/,
  "src/publish/snapshot.ts": /^src\/readings(?:\/index)?(?:\.ts)?$/,
  "src/publish/record.ts": /^src\/scores(?:\/index)?(?:\.ts)?$/,
};
const vendorOwners: Record<string, string[]> = {
  "@coingecko/coingecko-typescript": ["src/market/adapters/"],
  "@solana-program/memo": ["src/proof/adapters/solana.ts", solanaRead + ".ts"],
  "@solana/kit": ["src/proof/adapters/solana.ts"],
  "@solana/codecs-strings": [solanaRead + ".ts"],
};

function files(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .filter(entry => !entry.name.startsWith(".") && entry.name !== "node_modules" && entry.name !== "out")
    .flatMap(entry => entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)]);
}

function under(name: string, prefix: string): boolean {
  return name === prefix || name.startsWith(prefix + "/");
}

function violation(source: string, specifier: string, typeOnly: boolean): string | undefined {
  if (source === roundSchedule) return "the round schedule has no dependencies";
  if (source === "scripts/demo.ts") {
    if (["node:fs", "node:os", "node:path"].includes(specifier)) return;
    return "demo may only use local build and serving utilities";
  }
  if (source === "scripts/release.ts") {
    if (["node:fs", "node:os", "node:path", "../src/cli/release-proof", "../src/release", "../src/storage",
      "./release-workspace", "./secret-scan"].includes(specifier)) return;
    return "release runner may only use release planning, release proof verification, storage and local runtime utilities";
  }
  if (source === "scripts/release-workspace.ts") {
    if (["node:fs", "node:path", "../src/release"].includes(specifier)) return;
    return "release workspace may only use local filesystem utilities and release planning";
  }
  if (source === "scripts/demo-video.ts") {
    if (["node:fs", "node:os", "node:path", "../src/demo-video", "./demo-video-chrome"].includes(specifier)) return;
    return "demo video runner may only use its browser adapter, planner and local runtime utilities";
  }
  if (source === "scripts/demo-video-chrome.ts") {
    if (["node:fs", "node:path", "../src/demo-video"].includes(specifier)) return;
    return "demo video browser adapter may only use local browser utilities and its planner";
  }
  if (source === "scripts/secret-scan.ts") {
    if (["node:fs", "node:path", "./secret-scan-reviewed.json"].includes(specifier)) return;
    return "secret scan may only use local scan utilities and its reviewed list";
  }
  if (under(source, "src/release")) {
    if (["node:path", "../core/errors", "../core/public-origin"].includes(specifier)) return;
    return "release planning may only use path and core utilities";
  }
  if (under(source, "src/demo-video")) {
    if (["node:path", "../core/demo-tour"].includes(specifier)) return;
    return "demo video tooling may only use path utilities and the shared tour plan";
  }
  const site = !source.startsWith("src/");
  const browserProof = proofInterface.test(source)
    || source === solanaRead + ".ts" || source === "src/proof/verify-bytes.ts";
  const owner = source.split("/")[1]!;
  const vendor = Object.keys(vendorOwners).find(pkg => under(specifier, pkg));
  if (vendor) {
    if (!vendorOwners[vendor]!.some(path => path.endsWith("/") ? source.startsWith(path) : source === path)) {
      return "vendor dependency must stay in its adapter";
    }
    return;
  }

  if (specifier.startsWith("node:") || specifier.startsWith("bun:")) {
    if ([proofExport, homeExport, assetData, badgeData, visibilityData].includes(source) && ["node:fs", "node:path"].includes(specifier)) return;
    if (source === panelData && ["node:fs", "node:path"].includes(specifier)) return;
    if (source === shareImage && ["node:fs", "node:path"].includes(specifier)) return;
    if (source === buildData && specifier === "node:path") return;
    if (source === assetPublisher) return "asset publisher must be pure";
    if (source === badgePublisher) return "badge publisher must be pure";
    if (source === visibilityPublisher) return "visibility publisher must be pure";
    if (site || owner === "core" || browserProof) {
      return "module must be browser-safe";
    }
    return;
  }
  let target: string;
  if (specifier.startsWith(".")) target = relative(root, resolve(root, dirname(source), specifier));
  else if (under(specifier, "@stonks-index/core")) target = specifier.replace("@stonks-index/core", "src/core");
  else {
    if (source === panelData && specifier === "server-only") return;
    if (site && /^(?:next(?:\/|$)|react(?:-dom)?(?:\/|$)|lucide-react$|tailwindcss(?:\/|$))/.test(specifier)) return;
    return "unapproved external dependency";
  }

  if (/^src\/core\/reader-schema(?:\.ts)?$/.test(target)
    && !["src/panel/adapters/claude.ts", "src/reader/reader-1.ts"].includes(source)) {
    return "only reader-1 and its Claude Code adapter use the reader schema";
  }
  if (/^src\/core\/home-read(?:\.ts)?$/.test(target) && !homeReadUsers.includes(source)) {
    return "only the home page, share content and feed exports use the home summary";
  }
  if (source === homeRead && !/^src\/core\/(?:home|board-agreement|verdict)(?:\.ts)?$/.test(target)) {
    return "the home summary may only use the published home model and board measures";
  }
  if (/^src\/core\/asset-read(?:\.ts)?$/.test(target) && source !== assetPage) {
    return "only the static asset page uses the asset summary";
  }
  if (source === assetRead && !(/^src\/core\/(?:home|verdict)(?:\.ts)?$/.test(target)
    || (typeOnly && /^src\/core\/(?:asset-page|visibility)(?:\.ts)?$/.test(target)))) {
    return "the asset summary may only use published payloads and shared verdict measures";
  }
  if (/^src\/core\/home-subtitle(?:\.ts)?$/.test(target) && source !== homePage) {
    return "only the home page uses the home subtitle";
  }
  if (source === homeSubtitle && !/^src\/core\/(?:home|round-schedule)(?:\.ts)?$/.test(target)) {
    return "the home subtitle may only use the published home model and round schedule";
  }
  if (/^src\/core\/round-schedule(?:\.ts)?$/.test(target) && ![homeSubtitle, methodPage].includes(source)) {
    return "only the home subtitle and method page use the displayed round schedule";
  }
  if (site) {
    if (/^site\/lib\/share-image(?:\.tsx)?$/.test(target) && !/^site\/app\/(?:.+\/)?opengraph-image\.tsx$/.test(source)) {
      return "only static Open Graph routes may read design tokens and fonts from disk";
    }
    if (/^site\/lib\/home-record(?:\.tsx)?$/.test(target) && source !== homePage) {
      return "only the static home page may use the home record strip";
    }
    if (/^site\/lib\/record-display(?:\.ts)?$/.test(target) && ![homeRecord, recordPage].includes(source)) {
      return "only the home record strip and record page use the record formatter";
    }
    if (/^site\/lib\/build-data(?:\.ts)?$/.test(target) && ![proofExport, homeExport, assetData, badgeData, panelData, visibilityData].includes(source)) {
      return "only static data loaders may resolve the build data directory";
    }
    if (/^site\/lib\/asset-data(?:\.ts)?$/.test(target) && !assetReaders.has(source)) {
      return "only the static export, asset pages, asset share images and home may read the asset payload from disk";
    }
    if (/^site\/lib\/visibility-data(?:\.ts)?$/.test(target)
      && ![visibilityPage, visibilityShareImage, homePage, homeShareImage, assetPage, homeExport].includes(source)) {
      return "only the static export, asset, home and visibility pages and their share images may read the visibility payload from disk";
    }
    if (/^site\/lib\/badge-data(?:\.ts)?$/.test(target) && !badgeReaders.includes(source)) {
      return "only the static export, badge pages and asset share images may read the badge index from disk";
    }
    if (under(target, "site/scripts") || /^(?:site\/lib\/home-export)(?:\.ts)?$/.test(target)) return "site build scripts are not browser-safe";
    if (source === panelData && typeOnly && panelPublishers.test(target)) return;
    if (under(target, "site") || under(target, "apps/site") || under(target, "data/site") || under(target, "src/core")
      || proofInterface.test(target)
      || /^(?:src\/proof\/verify-bytes|src\/proof\/adapters\/solana-read)(?:\.ts)?$/.test(target)) return;
    return "site may import published JSON and browser-safe modules";
  }
  // The verifier and public RPC adapter must stay browser-safe transitively.
  if (browserProof && !under(target, "src/core") && !proofInterface.test(target)) {
    return "browser proof modules may only depend on core and the proof interface";
  }
  const [base, module] = target.split("/");
  if (base !== "src" || !module) return "import escapes src";
  if (module === "release") return "only the release script may use release planning";
  if (module === "demo-video") return "only the demo video tooling may use demo video planning";
  if (target.includes("/adapters/") && owner !== "cli" && owner !== module) return "use the adapter interface";
  if (owner === "reader" && module === "panel" && !/^src\/panel(?:\/index(?:\.ts)?)?$/.test(target)) {
    return "reader must use the ModelProvider interface";
  }
  if (owner === "scores" && module === "market" && !/^src\/market(?:\/index(?:\.ts)?)?$/.test(target)) {
    return "scores must use the MarketRegistry interface";
  }
  if (source === "src/cli/pipeline.ts" && (target.includes("/adapters/") || module === "proof")) {
    return "pipeline must use injected model, proof, price history and on-chain ports";
  }
  if (/^src\/market\/adapters\/coingecko-onchain(?:\.ts)?$/.test(target) && source !== "src/cli/main.ts") {
    return "only the CLI may construct the on-chain adapter";
  }
  if (/^src\/market\/onchain(?:\.ts)?$/.test(target)
    && !["src/cli/pipeline.ts", "src/market/adapters/coingecko-onchain.ts"].includes(source)) {
    return "only coverage and its adapter use the on-chain port";
  }
  if (source === "src/market/adapters/coingecko-record.ts" && /^src\/core\/onchain-coverage(?:\.ts)?$/.test(target)) {
    return "the coin registry handles CoinGecko coin data only";
  }
  if (owner === "cli" && /^(?:src\/panel\/runner|src\/panel\/commands)(?:\.ts)?$/.test(target)
    && source !== "src/cli/panel.ts") {
    return "live panel construction belongs in cli/panel";
  }
  if (source === publishRunner && /^src\/(?:guard|reader|readings|storage)(?:\/index)?(?:\.ts)?$/.test(target)) return;
  if (source === publishRunner && /^src\/storage\/(?:onchain|publication)(?:\.ts)?$/.test(target)) return;
  if (source === publishRunner && /^src\/rounds\/ledger(?:\.ts)?$/.test(target)) return;
  if (source === publishRunner && /^src\/scores\/types(?:\.ts)?$/.test(target)) return;
  if (source === publishRunner && /^src\/scores(?:\/index)?(?:\.ts)?$/.test(target)) return;
  if (source === "src/publish/home.ts" && /^src\/readings(?:\/index)?(?:\.ts)?$/.test(target)) return;
  if (source === "src/publish/csv.ts") {
    if (under(target, "src/core") || /^src\/readings\/measures(?:\.ts)?$/.test(target)
      || (typeOnly && /^src\/publish\/index(?:\.ts)?$/.test(target))) return;
    return "CSV publishing may only use pure measures, core and published input types";
  }
  if (["src/publish/home.ts", "src/publish/snapshot.ts"].includes(source)
    && /^src\/readings\/comparison(?:\.ts)?$/.test(target)) return;
  if (source === "src/publish/snapshot.ts" && /^src\/readings\/measures(?:\.ts)?$/.test(target)) return;
  if (source === visibilityPublisher && /^src\/readings\/(?:comparison|measures|registry)(?:\.ts)?$/.test(target)) return;
  if (source === badgePublisher && !under(target, "src/core")) return "badge publisher may only import core";
  if (source === assetPublisher) {
    if (under(target, "src/core") || /^src\/(?:readings\/registry|scores\/summaries)(?:\.ts)?$/.test(target)) return;
    if (typeOnly && /^src\/(?:reader|readings|scores\/types)(?:\.ts)?$/.test(target)) return;
    return "asset publisher may only import core, pure transforms, and input types";
  }
  if (publisherInputs[source]?.test(target) && (source !== "src/publish/snapshot.ts" || typeOnly)) return;
  if (owner === module || owner === "cli" || edges[owner]?.includes(module)) return;
  return "module dependency violates architecture boundaries";
}

function check(path: string) {
  const source = relative(root, path);
  const ast = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);

  const inspectImport = (expression: ts.Node | undefined, typeOnly = false) => {
    if (!expression) return;
    const failure = ts.isStringLiteralLike(expression) ? violation(source, expression.text, typeOnly) : "computed import cannot be checked";
    if (failure) errors.push(`${source}:${ast.getLineAndCharacterOfPosition(expression.getStart()).line + 1} ${failure}`);
  };

  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node)) inspectImport(node.moduleSpecifier, node.importClause?.isTypeOnly);
    if (ts.isExportDeclaration(node)) inspectImport(node.moduleSpecifier, node.isTypeOnly);
    if (ts.isExternalModuleReference(node)) inspectImport(node.expression);
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) inspectImport(node.argument.literal, true);
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
      || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) inspectImport(node.arguments[0]);
    ts.forEachChild(node, visit);
  }
  visit(ast);
}

for (const directory of ["src", "site", "apps/site"]) {
  for (const file of files(join(root, directory)).filter(path => code.test(path))) check(file);
}
check(join(root, "scripts/demo.ts"));
check(join(root, "scripts/demo-video.ts"));
check(join(root, "scripts/demo-video-chrome.ts"));
check(join(root, "scripts/release.ts"));
check(join(root, "scripts/release-workspace.ts"));
check(join(root, "scripts/secret-scan.ts"));
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log("Import boundaries passed");
}
