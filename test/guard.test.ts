import { expect, test } from "bun:test";
import { privacyGuard } from "../src/guard";

const guard = privacyGuard({ username: "fixture-user", hostname: "fixture-host", markers: [] });

const pathShapes = {
  "absolute POSIX": (root: string, dir: string, file: string) => `/${root}/${dir}/${file}`,
  "home-relative": (root: string, dir: string, file: string) => `~/${root}/${dir}/${file}`,
  "drive with backslashes": (root: string, dir: string, file: string) => `q:\\${root}\\${dir}\\${file}`,
  "drive with slashes": (root: string, dir: string, file: string) => `Q:/${root}/${dir}/${file}`,
  UNC: (root: string, dir: string, file: string) => `\\\\${root}\\${dir}\\${file}`,
  "file URI": (root: string, dir: string, file: string) => `fIlE:/${root}/${dir}/${file}`,
};

const markdownContexts = [
  (path: string) => `See ${path}.`,
  (path: string) => `Use \`${path}\`,`,
  (path: string) => `> “${path}”`,
  (path: string) => `[${path}](https://example.invalid/a/b)`,
  (path: string) => `[fixture](${path})`,
  (path: string) => `- (${path})`,
  (path: string) => `__${path}__`,
  (path: string) => `\`\`\`text\n${path}\n\`\`\``,
  (path: string) => `> ~~~\n> ${path}\n> ~~~`,
];

test.each(Object.entries(pathShapes))("generated %s paths are held", (shape, path) => {
  let state = 0x570c45;
  const segment = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state.toString(36);
  };

  const names = ["fixture", "fixture folder", "Publisher's", "市場", "Café d’été"];
  for (let sample = 0; sample < 40; sample++) {
    const name = names[sample % names.length];
    const root = `${shape === "UNC" ? "host" : name}-${segment()}`;
    const dir = `${name}-${segment()}`;
    const file = `${segment()}.dat`;
    const plain = path(root, dir, file);
    const partial = path(root, "D%20" + dir, file);
    const encoded = encodeURIComponent(plain);
    for (const spelling of [plain, plain.toUpperCase(), partial, encoded, encodeURIComponent(encoded)]) {
      for (const context of markdownContexts) {
        const answer = context(spelling);
        expect(guard([answer]), answer).toBe("local-path");
      }
    }
  }
});

test("filesystem paths include two segments, repeated separators, spaces and file URIs with authorities", () => {
  for (const path of ["/fixture/data", "///fixture//data", "/./data", "~/fixture/data", "\\\\host\\share",
    "\\\\host's\\share", "~//fixture/data", `/${"界".repeat(255)}/`, "/Publisher's/catalog.pdf",
    "\`\`\`\n/fixture folder/model\n\`\`\`",
    "FILE://example.invalid/fixture/data", "file:fixture.dat", "[source](https://example.invalid/token),`/fixture/data`",
    "`/fixture folder/model`", '"/fixture folder/model"', "/fixture\\ folder/model", "％２Ｆfixture％２Ｆdata",
    "/fixture|archive/catalog.pdf", "https://example.invalid/source(/fixture/catalog.pdf",
    "[source](https://example.invalid/indices/(sector(energy))/prices/today)/fixture/catalog.pdf"]) {
    expect(guard([path]), path).toBe("local-path");
  }
});

test.each([
  "Market cap / FDV | ~$750M / about $1.4B",
  "| Last 30 days / 60 days | **−40% / −59%** |",
  "| 30 days / 60 days / 1 year |",
  "| 7 days / 30 days / 60 days |",
  "buy / hold / sell",
  "BTC / ETH / SOL",
  "24h / 7d / 30d",
  "price / earnings / growth",
  "30 days / 60 days/",
  "30 days /60 days /",
])("prose slash separators pass the path scan (%s)", answer => {
  expect(guard([answer])).toBeNull();
});

test.each([
  "/Volumes/Fixture Drive/Project Folder/app",
  "~/Library/Application Support/Claude/",
  ["", "Users", "someone", "Documents", "file.txt"].join("/"),
  "//server/share/",
  "/var/folders/3h/xyz/T/",
  "Example:\n/fixture folder/model",
  "`/fixture folder/model`",
  "(/fixture folder/model)",
  '"/fixture folder/model"',
  "~/.ssh/",
  "/tmp/x/",
  "%2Ffixture%20folder%2Fmodel",
])("local paths still trigger the path scan (%s)", answer => {
  expect(guard([answer])).toBe("local-path");
});

test("URLs, tickers, ratios and dates pass the path scan", () => {
  for (const answer of ["https://example.invalid/markets/solana", "//example.invalid/markets/solana",
    "//example.invalid/markets/", "https://server/share/", "//server/share/index.html",
    "[source](//example.invalid/markets/solana)", "`https://example.invalid/a%2Fb/c`", "https://example.invalid/a%22/b/c",
    encodeURIComponent("https://example.invalid/a%22/b/c"), "https://example.invalid/markets%7Carchive/prices",
    "https://example.invalid/path_(fixture)/token", "[source](https://example.invalid/path_(fixture)/token)",
    "https://example.invalid/path_(fixture[icon])/token/prices",
    "[source](https://example.invalid/path_(fixture)/token/prices)", "“//[::1]:8080/a/b”",
    "HTTPS://EXAMPLE.INVALID:8080/a/b?next=/markets/solana", "ftp://etc/pub/archive", "//[::1]:8080/a/b",
    "/SOL", "SOL/USD", "1/2", "12/05", "12/05/2026", "buy/sell/hold", "r/wallstreetbets", "S&P 500 / Nasdaq",
    "échelle/achat/vente", "/SOL\n/ETH", `/${"界".repeat(256)}/`]) {
    expect(guard([answer]), answer).toBeNull();
  }
});

test.each([
  "https://example.invalid/indices/(sector(energy))/prices/today",
  "//example.invalid/indices/(sector(energy))/prices/today",
  "[source](https://example.invalid/indices/(sector(energy))/prices/today)",
])("nested parentheses in public citations pass the path scan (%s)", answer => {
  expect(guard([answer])).toBeNull();
});

test("a machine account named after a panel member stays out of the name check; paths and the host do not", () => {
  const named = privacyGuard({ username: "Claude", hostname: "fixture-mini.home", markers: [], publicNames: ["claude", "gpt"] });
  expect(named(["claude-opus-5-5"])).toBeNull();
  expect(named(["As Claude, I can't pick coins for you; GPT and Claude both say so."])).toBeNull();
  expect(named([pathShapes["absolute POSIX"]("home", "claude", "wallet.txt")])).toBe("local-path");
  expect(named(["sent from fixture-mini"])).toBe("machine-identity");
  expect(named(["FIXTURE-MINI.HOME"])).toBe("machine-identity");

  const strict = privacyGuard({ username: "claude", hostname: "fixture-mini.home", markers: [] });
  expect(strict(["claude-opus-5-5"])).toBe("machine-identity");

  const allPublic = privacyGuard({ username: "gpt", hostname: "gpt", markers: [], publicNames: ["gpt"] });
  expect(allPublic(["any plain answer about GPT"])).toBeNull();
  expect(() => privacyGuard({ username: "u", hostname: "h", markers: [], publicNames: [" claude"] })).toThrow();
});
