import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { getBase58Decoder } from "@solana/kit";
import { LEGACY_MEMO_PROGRAM_ADDRESS_V3 } from "@solana-program/memo";
import { jsonBytes, sha256 } from "../src/core/bytes";
import type { Asset } from "../src/core/types";
import { coinGecko, paced } from "../src/market/adapters/coingecko";
import { discover, eligible, HOUSE_MINTS } from "../src/market/discovery";
import { readPilot, replayReceipt } from "../src/panel/adapters/replay";
import type { PilotMetadata } from "../src/panel/adapters/replay";
import * as solana from "../src/proof/adapters/solana";

const temporary: string[] = [];
const scratch = (label: string) => {
  const dir = mkdtempSync(join(tmpdir(), label));
  temporary.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const inertCredential = "fixture-does-not-authorize";
function transport(compare: (url: string, init?: RequestInit) => Response) {
  return (async (input, init) => compare(String(input), init)) as typeof fetch;
}

test("pilot adapter preserves all 54 synthetic coordinates byte for byte and prints only counts and hashes", async () => {
  const root = scratch("stonks-pilot-synthetic-");
  const metadataPath = join(root, "research", "pilot", "pilot.json");
  const meta = {
    round_id: "synthetic-pilot", collected_from: "synthetic", collected_to: "synthetic",
    samples_per_question: 3, members: ["claude", "gpt", "grok"].map(id => ({ id, label: "Synthetic", tool: "synthetic" })),
    caveat: "Synthetic byte fixture. Contains no pilot answers.",
  };
  const questions = ["open-crypto", "open-solana", "open-memes", "verdict-sol", "bought-sol", "sold-sol"]
    .map(id => ({ id, text: "synthetic", group: "synthetic" }));
  const pilot: PilotMetadata = { meta, questions, answers: [], assets: { synthetic: { price_usd: null } } };
  const rawByPath = new Map<string, Uint8Array<ArrayBuffer>>();
  const prefix = new TextEncoder().encode("\ufeffSYNTHETIC PRIVATE TEST BYTES\r\n ");
  for (const [memberIndex, member] of meta.members.entries()) {
    for (const [questionIndex, question] of questions.entries()) {
      for (const sample of [1, 2, 3]) {
        const file = `research/pilot/raw/${member.id}/${question.id}.${sample}.txt`;
        const path = join(root, file);
        const bytes = Uint8Array.from([...prefix, memberIndex, questionIndex, sample, 0xff]);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, bytes);
        pilot.answers.push({ member: member.id, question: question.id, sample, file });
        rawByPath.set(file, bytes);
      }
    }
  }
  writeFileSync(metadataPath, jsonBytes(pilot));
  const adapter = readPilot(metadataPath);
  const projected = await adapter.serialize();
  expect(projected.market.assets.synthetic).toEqual({ price_usd: null });
  for (const original of pilot.answers) {
    const replay = projected.answers.answers.find(item =>
      item.member === original.member && item.question === original.question && item.sample === original.sample);
    expect(replay).toBeDefined();
    const raw = rawByPath.get(original.file)!;
    expect(Uint8Array.from(Buffer.from(replay!.rawBase64, "base64"))).toEqual(raw);
    expect(replay!.sha256).toBe(await sha256(raw));
  }
  const args = [process.execPath, "run", "--silent", "replay", "--", metadataPath];
  const a = Bun.spawnSync(args);
  const b = Bun.spawnSync(args);
  expect(a.exitCode).toBe(0);
  expect(b.exitCode).toBe(0);
  expect(a.stderr.toString() + b.stderr.toString()).toBe("");
  expect(a.stdout).toEqual(b.stdout);
  const receipt = JSON.parse(a.stdout.toString());
  expect(receipt).toEqual(await replayReceipt(adapter));
  expect(receipt).toEqual({ passed: 54, failed: 0, answersSha256: expect.stringMatching(/^[\da-f]{64}$/),
    marketSha256: expect.stringMatching(/^[\da-f]{64}$/) });
  expect(a.stdout.toString()).not.toContain("SYNTHETIC");

  rmSync(join(root, pilot.answers[0]!.file));
  const shortened = Bun.spawnSync(args);
  expect(shortened.exitCode).toBe(1);
  expect(JSON.parse(shortened.stdout.toString())).toEqual({ passed: 53, failed: 1 });
  expect(shortened.stderr.toString()).toBe("");

  writeFileSync(metadataPath, "{\"synthetic malformed metadata\": ");
  const invalid = Bun.spawnSync(args);
  expect(invalid.exitCode).toBe(1);
  expect(JSON.parse(invalid.stdout.toString())).toEqual({ passed: 0, failed: 1 });
  expect(invalid.stderr.toString()).toBe("");
});

test("basket eligibility excludes tokens issued elsewhere, both house mint identities, stables, wrapped and staked forms", () => {
  const asset: Asset = {
    id: "synthetic", name: "Synthetic", symbol: "SYN", rank: null, priceUsd: null, marketCapUsd: 1,
    volumeUsd: null, change7dPct: null, categories: ["Solana Ecosystem"], homeChain: "solana", solanaMint: null,
    fetchedAt: "synthetic",
  };
  expect(eligible(asset)).toBe(true);
  for (const id of ["stonks", "stnk"]) expect(eligible({ ...asset, id })).toBe(false);
  for (const solanaMint of HOUSE_MINTS) expect(eligible({ ...asset, solanaMint })).toBe(false);
  for (const category of ["USD Stablecoin", "Wrapped Tokens", "Liquid Staking Tokens", "Staked SOL", "LP Tokens",
    "Tokenized Treasury Bills (T-Bills)", "Real World Assets (RWA)"]) {
    expect(eligible({ ...asset, categories: [category] })).toBe(false);
  }
  expect(eligible({ ...asset, categories: null })).toBe(false);
  for (const homeChain of ["ethereum", null]) expect(eligible({ ...asset, homeChain })).toBe(false);
  expect(eligible({ ...asset, priceUsd: 1.02, change7dPct: 0.2 })).toBe(false);
  expect(eligible({ ...asset, priceUsd: 1.02, change7dPct: -6 })).toBe(true);
  expect(eligible({ ...asset, priceUsd: 0.5, change7dPct: 0.2 })).toBe(true);
  expect(eligible({ ...asset, priceUsd: 1.02, change7dPct: null })).toBe(true);
});

test("candidate discovery uses exact names and Solana mints and retains unresolved addresses", () => {
  const [presentMint, unknownMint] = ["A".repeat(32), "B".repeat(32)];
  const rows = [
    { id: "found-by-contract", name: "Unmentioned", symbol: "UNM", platforms: { solana: presentMint! } },
    { id: "found-by-name", name: "Fixture Asset", symbol: "FIX" },
    { id: "found-by-ticker", name: "Elsewhere", symbol: "TCK" },
    { id: "known", name: "Already Known", symbol: "KNOWN" },
  ];
  expect(discover([`SYNTHETIC: Fixture Asset, Already Known, $TCK and ${presentMint}, ${unknownMint}.`], rows, new Set(["known"])))
    .toEqual({ ids: ["found-by-contract", "found-by-name", "found-by-ticker"], mints: [unknownMint] });
});

test("RPC decoder requires a successful transaction signed with the Memo program and payer", () => {
  const signature = "A".repeat(88);
  const signer = "B".repeat(44);
  const memo = "SYNTHETIC LOCAL MEMO";
  const encoded = getBase58Decoder().decode(new TextEncoder().encode(memo));
  const message = {
    accountKeys: [signer, LEGACY_MEMO_PROGRAM_ADDRESS_V3],
    header: { numRequiredSignatures: 1 },
    instructions: [{ programIdIndex: 1, accounts: [0], data: encoded }],
  };
  const finalized = { slot: 1, blockTime: 2, meta: { err: null }, transaction: { signatures: [signature], message } };
  expect(solana.decodeMemo(finalized, signature)).toEqual({ signature, signer, memo, slot: 1, blockTime: 2 });
  expect(() => solana.decodeMemo({ ...finalized, meta: { err: "Synthetic failure" } }, signature)).toThrow();
  expect(() => solana.decodeMemo(finalized, "C".repeat(88))).toThrow();
  message.instructions[0]!.accounts = [];
  expect(() => solana.decodeMemo(finalized, signature)).toThrow();
});

test.each([
  ["network failure", () => { throw new TypeError("Synthetic network error"); }],
  ["timeout", () => { throw new DOMException("Synthetic timeout", "TimeoutError"); }],
  ["HTTP 429", () => new Response("Rate limited", { status: 429 })],
  ["HTTP 503", () => Response.json({ unavailable: true }, { status: 503 })],
  ["unparseable body", () => new Response("Not JSON")],
  ["HTTP 429 with a JSON-RPC error body", () => Response.json({ jsonrpc: "2.0", id: 1, error: {
    code: 429, message: "Synthetic rate limit",
  } }, { status: 429 })],
  ["a node reporting itself behind", () => Response.json({ jsonrpc: "2.0", id: 1, error: {
    code: -32005, message: "Synthetic node behind",
  } })],
] as const)("Solana RPC retries a read after %s", async (_label, fail) => {
  const waits: number[] = [];
  let attempts = 0;
  const result = await solana.solanaRpc("devnet", "getTransaction", [], undefined, {
    async fetch(_url, init) {
      expect(init.signal?.aborted).toBe(false);
      if (++attempts === 1) return fail();
      return Response.json({ jsonrpc: "2.0", id: 1, result: null }, {
        headers: { "access-control-allow-origin": "*" },
      });
    },
    async wait(ms) { waits.push(ms); },
  });
  expect(result).toEqual({ result: null, cors: "*" });
  expect(attempts).toBe(2);
  expect(waits).toEqual([1_000]);
});

test.each([
  ["getBalance", () => Response.json({ jsonrpc: "2.0", id: 1, error: {
    code: -32602, message: "Synthetic RPC error",
  } })],
  ["getBalance", () => Response.json({ denied: true }, { status: 403 })],
  ["sendTransaction", () => new Response("Unavailable", { status: 503 })],
  ["requestAirdrop", () => { throw new TypeError("Synthetic network error"); }],
] as const)("Solana RPC stops %s on a non-retryable response or operation", async (method, fail) => {
  let attempts = 0;
  const waits: number[] = [];
  await expect(solana.solanaRpc("devnet", method, [], undefined, {
    async fetch() { attempts++; return fail(); },
    async wait(ms) { waits.push(ms); },
  })).rejects.toThrow("Solana RPC request failed");
  expect(attempts).toBe(1);
  expect(waits).toEqual([]);
});

test("mainnet balance still unavailable after three attempts stops the runner without selecting devnet", async () => {
  const addresses = {
    mainnet: async () => "synthetic-mainnet-address",
    devnet: async () => "synthetic-devnet-address",
  };
  const networks: string[] = [];
  const waits: number[] = [];
  const rpc: typeof solana.solanaRpc = (cluster, method, params) => solana.solanaRpc(cluster, method, params, undefined, {
    async fetch(_url, init) {
      networks.push(cluster);
      expect(JSON.parse(String(init.body)).method).toBe("getBalance");
      return new Response("Unavailable", { status: 503 });
    },
    async wait(ms) { waits.push(ms); },
  });
  await expect(solana.chooseFundedCluster(addresses, rpc)).rejects.toThrow("Mainnet signer balance check unavailable");
  expect(networks).toEqual(["mainnet", "mainnet", "mainnet"]);
  expect(waits).toEqual([1_000, 4_000]);
});

test("confirmed mainnet balance preserves the funded cluster rule", async () => {
  const addresses = {
    mainnet: async () => "synthetic-mainnet-address",
    devnet: async () => "synthetic-devnet-address",
  };
  const balance = (mainnet: number): typeof solana.solanaRpc => async cluster => ({
    result: { value: cluster === "mainnet" ? mainnet : 5_000 }, cors: null,
  });
  expect(await solana.chooseFundedCluster(addresses, balance(0))).toBe("devnet");
  expect(await solana.chooseFundedCluster(addresses, balance(5_000))).toBe("mainnet");
});

test("official market SDK captures both global pages, the ecosystem, trending and the first eligible basket", async () => {
  const marketRow = (id: string, market_cap: number | null) => ({
    id, name: id, symbol: id, market_cap, market_cap_rank: null, current_price: null, total_volume: null,
  });
  const bases = ["bitcoin", "ethereum", "solana"].map(id => marketRow(id, 1000));
  const top = [
    "stable-test", "stonks", "wrapped-test", "house-alias-test", "staking-governance-test", "asset-2", "asset-3",
  ];
  const ecosystem = [
    ...top.map((id, rank) => marketRow(id, 900 - rank)),
    ...Array.from({ length: 243 }, (_, index) => marketRow("ecosystem-test-" + index, null)),
  ];
  const excludedMint = [...HOUSE_MINTS][0]!;
  const details = new Map([
    ["stable-test", { categories: ["Stablecoins"] }],
    ["wrapped-test", { categories: ["Wrapped Tokens"] }],
    ["house-alias-test", { categories: ["Solana Ecosystem"], platforms: { solana: excludedMint } }],
    ["staking-governance-test", { categories: ["Liquid Staking Governance Tokens"] }],
  ]);
  let pageTwoUnavailable = false;
  const pathsCalled: string[] = [];
  const market = coinGecko({ tier: "demo", key: inertCredential }, transport((input, init) => {
    const url = new URL(input);
    expect(url.host).toBe("api.coingecko.com");
    expect(new Headers(init?.headers).get("x-cg-demo-api-key")).toBe(inertCredential);
    pathsCalled.push(url.pathname + url.search);
    if (url.pathname.endsWith("/coins/markets")) {
      expect(url.searchParams.get("price_change_percentage")).toBe("7d");
      if (url.searchParams.get("category") === "solana-ecosystem") return Response.json(ecosystem);
      if (url.searchParams.get("page") === "2" && pageTwoUnavailable) return new Response(null, { status: 503 });
      const page = url.searchParams.get("page");
      const size = page === "1" ? 247 : 250;
      return Response.json([
        ...(page === "1" ? bases : []),
        ...Array.from({ length: size }, (_, index) => marketRow(`global-test-${page}-${index}`, null)),
      ]);
    }
    if (url.pathname.endsWith("/search/trending")) {
      return Response.json({ coins: [{ item: { id: "synthetic-trending", name: "Synthetic Trending", symbol: "SYN" } }] });
    }
    const id = url.pathname.split("/").at(-1)!;
    return Response.json({ id, asset_platform_id: "solana", ...(details.get(id) ?? { categories: ["Solana Ecosystem"] }) });
  }));
  const snapshot = await market.capture([], AbortSignal.timeout(1_000));
  expect(snapshot.global).toHaveLength(500);
  expect(snapshot.solana).toHaveLength(250);
  expect(snapshot.trending.map(asset => asset.id)).toEqual(["synthetic-trending"]);
  expect(snapshot.basket.map(asset => asset.id)).toEqual([
    "bitcoin", "ethereum", "solana", "staking-governance-test", "asset-2", "asset-3",
  ]);
  expect(snapshot.basket[0]).toMatchObject({ priceUsd: null, volumeUsd: null, change7dPct: null });
  expect(snapshot.missing).toEqual([]);
  expect(pathsCalled.every(path => !path.includes("/coins/stonks"))).toBe(true);

  pageTwoUnavailable = true;
  const frozen = snapshot.basket.map(asset => asset.id);
  const partial = await market.capture(frozen, AbortSignal.timeout(1_000));
  expect(partial.basket.map(asset => asset.id)).toEqual(frozen);
  expect(partial.global).toHaveLength(250);
  expect(partial.missing).toContain("global-page-2");
});

test("the keyless tier sends no key header and paced calls keep their spacing", async () => {
  const headers: (string | null)[] = [];
  const market = coinGecko({ tier: "public" }, (async (input: string | URL | Request, init?: RequestInit) => {
    headers.push(new Headers(init?.headers).get("x-cg-demo-api-key"));
    expect(new URL(String(input)).host).toBe("api.coingecko.com");
    return Response.json({ coins: [] });
  }) as typeof fetch);
  expect(market.captureBudgetMs).toBeGreaterThan(120_000);
  await market.candidates({ source: "CoinGecko", capturedFrom: "", capturedTo: "", global: [], solana: [], trending: [], basket: [], missing: [] },
    [], AbortSignal.timeout(30_000)).catch(() => undefined);
  expect(headers.length).toBeGreaterThan(0);
  expect(headers.every(value => value === null)).toBe(true);

  const times: number[] = [];
  const spaced = paced((async () => { times.push(Date.now()); return new Response("ok"); }) as unknown as typeof fetch, 40);
  await Promise.all([spaced("https://a.test"), spaced("https://a.test"), spaced("https://a.test")]);
  expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(35);
  expect(times[2]! - times[1]!).toBeGreaterThanOrEqual(35);
});
