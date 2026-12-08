import { getBase58Encoder } from "@solana/codecs-strings";
import { LEGACY_MEMO_PROGRAM_ADDRESS_V3 } from "@solana-program/memo";
import type { Cluster } from "../../core/types";
import { RunError } from "../../core/errors";
import type { LandedMemo, Lookup } from "../index";

export const RPC: Record<Cluster, string> = {
  mainnet: "https://api.mainnet-beta.solana.com",
  devnet: "https://api.devnet.solana.com",
};
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;
const READ_METHODS = new Set(["getBalance", "getLatestBlockhash", "getTransaction", "getSignatureStatuses"]);
const RETRY_DELAYS_MS = [1_000, 4_000];
const NODE_UNHEALTHY = -32005;

export function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}

interface RpcOptions {
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  wait?: (ms: number) => Promise<void>;
}

export async function solanaRpc(cluster: Cluster, method: string, params: unknown[], origin?: string, {
  fetch: request = fetch, wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
}: RpcOptions = {}) {
  const retryDelays = READ_METHODS.has(method) ? RETRY_DELAYS_MS : [];
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  for (let attempt = 0; ; attempt++) {
    let response: Response | undefined;
    let data: Record<string, unknown> | undefined;
    try {
      response = await request(RPC[cluster], {
        method: "POST",
        headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
        body,
        signal: AbortSignal.timeout(12_000), redirect: "error",
      });
      data = object(await response.json());
    } catch {
      // Fetch or body decoding failed. The HTTP status can still be available.
    }

    if (response?.ok && data && !data.error && "result" in data) {
      return { result: data.result, cors: response.headers.get("access-control-allow-origin") };
    }
    // Public RPC answers rate limits and overload with HTTP 429 or 5xx, often with a JSON-RPC error body, so the
    // status decides. A node that reports itself unhealthy or behind (-32005) is also worth another try.
    const transient = !response || !data || response.status === 429 || response.status >= 500
      || object(data.error).code === NODE_UNHEALTHY;
    const delay = retryDelays[attempt];
    if (!transient || delay === undefined) break;
    await wait(delay);
  }
  throw new RunError("Solana RPC request failed");
}

export function decodeMemo(value: unknown, signature: string): LandedMemo {
  const receipt = object(value);
  const transaction = object(receipt.transaction);
  const message = object(transaction.message);
  const keys: unknown[] = Array.isArray(message.accountKeys) ? message.accountKeys : [];
  const instructions: unknown[] = Array.isArray(message.instructions) ? message.instructions : [];
  const instruction = object(instructions[0]);
  const signers: unknown[] = Array.isArray(transaction.signatures) ? transaction.signatures : [];
  const accounts: unknown[] = Array.isArray(instruction.accounts) ? instruction.accounts : [];
  const { slot, blockTime } = receipt;
  if (object(receipt.meta).err !== null || instructions.length !== 1 || signers.length !== 1 || signers[0] !== signature
    || object(message.header).numRequiredSignatures !== 1 || typeof keys[0] !== "string" || !BASE58.test(keys[0])
    || typeof instruction.programIdIndex !== "number" || keys[instruction.programIdIndex] !== LEGACY_MEMO_PROGRAM_ADDRESS_V3
    || accounts.length !== 1 || accounts[0] !== 0 || typeof instruction.data !== "string" || !BASE58.test(instruction.data)
    || typeof slot !== "number" || !Number.isSafeInteger(slot) || slot < 1
    || typeof blockTime !== "number" || !Number.isSafeInteger(blockTime) || blockTime < 1) {
    throw new RunError("Finalized transaction is not the expected signed memo");
  }
  const memo = new TextDecoder("utf-8", { fatal: true }).decode(getBase58Encoder().encode(instruction.data));
  return { signature, signer: keys[0], memo, slot, blockTime };
}

export async function lookupMemo(cluster: Cluster, signature: string): Promise<Lookup> {
  if (!BASE58.test(signature)) throw new RunError("Invalid transaction signature");
  const { result } = await solanaRpc(cluster, "getTransaction", [
    signature, { commitment: "finalized", encoding: "json", maxSupportedTransactionVersion: 0 },
  ]);
  if (result !== null) {
    if (object(object(result).meta).err) return { status: "failed" };
    return { status: "finalized", memo: decodeMemo(result, signature) };
  }

  const statuses = object((await solanaRpc(cluster, "getSignatureStatuses", [
    [signature], { searchTransactionHistory: true },
  ])).result).value;
  if (!Array.isArray(statuses) || statuses.length !== 1) throw new RunError("Invalid signature status receipt");
  if (statuses[0] === null) return { status: "absent" };
  return { status: object(statuses[0]).err ? "failed" : "pending" };
}
