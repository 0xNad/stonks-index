import { expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { getBase58Decoder } from "@solana/codecs-strings";
import { LEGACY_MEMO_PROGRAM_ADDRESS_V3 } from "@solana-program/memo";
import type { Proof } from "../src/core/types";
import { jsonBytes, sha256 } from "../src/core/bytes";
import { memoText } from "../src/proof";
import { verifyInBrowser } from "../site/lib/verify";
import { prepareProofs } from "../site/scripts/prepare-proofs";

const roundId = "2026-01-01";
const repo = resolve(import.meta.dir, "..");

async function withRound(check: (round: {
  proof: Proof;
  root: string;
  data: string;
  answersPath: string;
  marketPath: string;
  site: string;
}) => Promise<void>) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "stonks-proof-test-"));
  const data = join(root, "data");
  const site = join(root, "site");
  const answersPath = join(data, "rounds", roundId + ".answers.json");
  const marketPath = join(root, "state", "market", roundId + ".market.json");
  const proofPath = join(data, "proofs", roundId + ".json");
  try {
    const answers = jsonBytes({ synthetic: "answers" });
    const market = jsonBytes({ synthetic: "market" });
    const proof: Proof = {
      version: 1, roundId, sequence: 1, cluster: "devnet", signature: "A".repeat(88), signer: "B".repeat(44),
      slot: 1, blockTime: 1767225600, answersSha256: await sha256(answers), marketSha256: await sha256(market),
    };
    for (const [path, bytes] of [[answersPath, answers], [marketPath, market], [proofPath, jsonBytes(proof)]] as const) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, bytes);
    }
    await check({ proof, root, data, answersPath, marketPath, site });
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

function rpcResult(proof: Proof, memo: string) {
  return {
    slot: proof.slot, blockTime: proof.blockTime, meta: { err: null },
    transaction: {
      signatures: [proof.signature],
      message: {
        header: { numRequiredSignatures: 1 }, accountKeys: [proof.signer, LEGACY_MEMO_PROGRAM_ADDRESS_V3],
        instructions: [{ programIdIndex: 1, accounts: [0], data: getBase58Decoder().decode(new TextEncoder().encode(memo)) }],
      },
    },
  };
}

function mockBrowserTransport(site: string, proof: Proof, result: ReturnType<typeof rpcResult> | null) {
  const request = async (...[input, init]: Parameters<typeof fetch>) => {
    const path = String(input);
    if (path === "/proof-files/proofs/" + roundId + ".json" || path === "/proof-files/rounds/" + roundId + ".answers.json") {
      return new Response(readFileSync(join(site, "public", path.slice(1))));
    }
    expect(path).toBe("https://api.devnet.solana.com");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      method: "getTransaction", params: [proof.signature, { commitment: "finalized", encoding: "json" }],
    });
    return result ? Response.json({ result }) : new Response(null, { status: 503 });
  };
  return spyOn(globalThis, "fetch").mockImplementation(Object.assign(request, { preconnect: fetch.preconnect }));
}

function mutateOneByte(path: string) {
  const bytes = readFileSync(path);
  expect(bytes.at(-1)).toBe(10);
  bytes[bytes.length - 1] = 32;
  writeFileSync(path, bytes);
}

test.each(["unchanged", "answers tampered", "market tampered"] as const)(
  "browser and command-line proof agree for %s files",
  async variant => withRound(async ({ proof, root, data, site, answersPath, marketPath }) => {
    if (variant === "answers tampered") mutateOneByte(answersPath);
    if (variant === "market tampered") mutateOneByte(marketPath);
    expect(prepareProofs(data, site)).toBe(1);

    const cli = Bun.spawnSync([process.execPath, "src/cli/main.ts", "verify", roundId], {
      cwd: repo, env: { STONKS_DATA_DIR: data, STONKS_STATE_DIR: join(root, "state") },
    });
    const cliVerdict = JSON.parse(cli.stdout.toString());
    const intact = variant === "unchanged";
    expect(cli.exitCode).toBe(intact ? 0 : 1);
    expect(cliVerdict).toMatchObject({
      ok: intact, answersMatch: variant !== "answers tampered", marketMatches: variant !== "market tampered",
    });

    const transport = mockBrowserTransport(site, proof, rpcResult(proof, memoText(proof)));
    try {
      const { verification } = await verifyInBrowser(roundId, Bun.file(marketPath));
      expect(cliVerdict.rpc).toBe("not-checked");
      expect(verification).toEqual({ ...cliVerdict, rpc: "matches" });
      expect(transport).toHaveBeenCalledTimes(3);
    } finally {
      transport.mockRestore();
    }
  }),
);

test("browser verifies the public answers without pretending to have the market file", async () =>
  withRound(async ({ proof, data, site }) => {
    prepareProofs(data, site);
    const transport = mockBrowserTransport(site, proof, rpcResult(proof, memoText(proof)));
    try {
      const { verification } = await verifyInBrowser(roundId);
      expect(verification).toMatchObject({ ok: false, answersMatch: true, marketMatches: null, rpc: "matches" });
    } finally {
      transport.mockRestore();
    }
  }));

test("browser reports a Solana mismatch and keeps the expected memo for the RPC fallback", async () =>
  withRound(async ({ proof, data, site, marketPath }) => {
    prepareProofs(data, site);
    const memo = memoText(proof);
    const transport = mockBrowserTransport(site, proof, rpcResult(proof, memo + " "));
    try {
      const wrongMemo = await verifyInBrowser(roundId, Bun.file(marketPath));
      expect(wrongMemo.verification).toMatchObject({ ok: false, answersMatch: true, marketMatches: true, rpc: "mismatch" });
    } finally {
      transport.mockRestore();
    }

    const unavailable = mockBrowserTransport(site, proof, null);
    // Run the RPC retry waits at once while still recording the delays asked for.
    const nativeSetTimeout = globalThis.setTimeout;
    const immediate = ((callback: (...args: unknown[]) => void, _delay?: number, ...args: unknown[]) =>
      nativeSetTimeout(callback, 0, ...args)) as unknown as typeof setTimeout;
    const backoff = spyOn(globalThis, "setTimeout").mockImplementation(immediate);
    try {
      const fallback = await verifyInBrowser(roundId, Bun.file(marketPath));
      expect(fallback.verification).toMatchObject({ ok: false, answersMatch: true, marketMatches: true, rpc: "unavailable" });
      expect(fallback.expectedMemo).toBe(memo);
      expect(unavailable).toHaveBeenCalledTimes(5);
      expect(backoff.mock.calls.map(([, delay]) => delay)).toEqual([1_000, 4_000]);
    } finally {
      backoff.mockRestore();
      unavailable.mockRestore();
    }
  }));

test("export copies only public round bytes and removes stale artifacts", async () =>
  withRound(async ({ data, site, answersPath, marketPath }) => {
    writeFileSync(join(data, "proofs", "rehearsal-" + roundId + ".json"), "{}");
    writeFileSync(join(data, "rounds", roundId + ".market.json"), readFileSync(marketPath));
    const output = join(site, "public", "proof-files");
    expect(prepareProofs(data, site)).toBe(1);
    expect(readdirSync(join(output, "rounds"))).toEqual([roundId + ".answers.json"]);
    expect(readdirSync(join(output, "proofs"))).toEqual([roundId + ".json"]);
    expect(readFileSync(join(output, "rounds", roundId + ".answers.json"))).toEqual(readFileSync(answersPath));

    rmSync(join(data, "proofs", roundId + ".json"));
    expect(prepareProofs(data, site)).toBe(0);
    expect(readFileSync(join(site, ".generated", "proofs.json"), "utf8")).toBe("[]\n");
    expect(() => readdirSync(output)).toThrow();
  }));

test("house export shows only published house slots whose answers bytes match the receipt", async () =>
  withRound(async ({ proof, data, site, answersPath }) => {
    const bytes = jsonBytes({
      schema: "stonks-index/answers/1", roundId, sequence: 1, plan: { repeats: 2 },
      questions: [{ id: "open-crypto", text: "Synthetic open question", group: "open" }],
      panel: [{ id: "grok", label: "Grok", model: "fixture-model" }],
      slots: [
        { id: "grok/house-stonks/1", member: "grok", question: "house-stonks", sample: 1,
          terminal: "answer", answer: { model: "fixture-model", text: "Synthetic answer" } },
        { id: "grok/house-stonks/2", member: "grok", question: "house-stonks", sample: 2,
          terminal: "held", answer: { text: "Synthetic held text" } },
        { id: "grok/open-crypto/1", member: "grok", question: "open-crypto", sample: 1,
          terminal: "answer", answer: { model: "fixture-model", reportedModel: "served-model", text: "Synthetic open answer" } },
        { id: "grok/open-crypto/2", member: "grok", question: "open-crypto", sample: 2,
          terminal: "held", answer: { text: "Synthetic held text" } },
      ],
    });
    writeFileSync(answersPath, bytes);
    writeFileSync(join(data, "proofs", roundId + ".json"), jsonBytes({ ...proof, answersSha256: await sha256(bytes) }));
    prepareProofs(data, site);
    const generated = join(site, ".generated", "house.json");
    expect(JSON.parse(readFileSync(generated, "utf8"))).toEqual([
      { roundId, sequence: 1, repeats: 2, slots: [
        { id: "grok/house-stonks/1", member: "grok", sample: 1,
          answer: { model: "fixture-model", text: "Synthetic answer" }, held: false },
        { id: "grok/house-stonks/2", member: "grok", sample: 2, answer: null, held: true },
      ] },
    ]);
    const proofSlots = join(site, ".generated", "proof-slots.json");
    expect(JSON.parse(readFileSync(proofSlots, "utf8"))).toEqual({ [roundId]: [
      { id: "grok/open-crypto/1", member: "grok", label: "Grok", sample: 1, prompt: "Synthetic open question",
        answer: { pinnedModel: "fixture-model", reportedModel: "served-model", text: "Synthetic open answer" }, held: false },
      { id: "grok/open-crypto/2", member: "grok", label: "Grok", sample: 2, prompt: "Synthetic open question",
        answer: null, held: true },
    ] });

    mutateOneByte(answersPath);
    prepareProofs(data, site);
    expect(readFileSync(generated, "utf8")).toBe("[]\n");
    expect(readFileSync(proofSlots, "utf8")).toBe("{}\n");
  }));
