import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { getAddMemoInstruction, LEGACY_MEMO_PROGRAM_ADDRESS_V3 } from "@solana-program/memo";
import {
  appendTransactionMessageInstruction, blockhash, createKeyPairSignerFromPrivateKeyBytes, createTransactionMessage,
  getBase64EncodedWireTransaction, getSignatureFromTransaction, pipe, setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
} from "@solana/kit";
import type { Cluster } from "../../core/types";
import { RunError } from "../../core/errors";
import { writeBytes } from "../../storage";
import type { Committer, SignedMemo } from "../index";

import { lookupMemo, object, RPC, solanaRpc } from "./solana-read";

export { decodeMemo, lookupMemo, solanaRpc } from "./solana-read";

const MEMO_FEE = 5_000;

export async function buildSignedMemo(signer: Awaited<ReturnType<typeof createKeyPairSignerFromPrivateKeyBytes>>,
  lifetime: { blockhash: string; lastValidBlockHeight: bigint }, memo: string): Promise<SignedMemo> {
  const { blockhash: recent, lastValidBlockHeight } = lifetime;
  const message = pipe(
    createTransactionMessage({ version: "legacy" }),
    message => setTransactionMessageFeePayerSigner(signer, message),
    message => setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash(recent), lastValidBlockHeight }, message),
    message => appendTransactionMessageInstruction(
      getAddMemoInstruction({ memo, signers: [signer] }, { programAddress: LEGACY_MEMO_PROGRAM_ADDRESS_V3 }), message),
  );
  const transaction = await signTransactionMessageWithSigners(message);
  return {
    signer: signer.address,
    signature: getSignatureFromTransaction(transaction),
    wire: getBase64EncodedWireTransaction(transaction),
  };
}

async function signerFor(state: string, cluster: Cluster, create: boolean) {
  const file = join(state, "signers", cluster + ".bin");
  if (create && !existsSync(file)) {
    const seed = crypto.getRandomValues(new Uint8Array(32));
    try { writeBytes(file, seed, true); } finally { seed.fill(0); }
  }
  if (!existsSync(file)) throw new RunError("Devnet signer setup is required");
  const stat = statSync(file);
  if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size !== 32) throw new RunError("Invalid signer file permissions or format");
  const seed = readFileSync(file);
  try { return await createKeyPairSignerFromPrivateKeyBytes(seed); } finally { seed.fill(0); }
}

export async function setupDevnet(state: string, airdrop: boolean): Promise<string> {
  const { address } = await signerFor(state, "devnet", true);
  if (airdrop && !await hasFeeBalance("devnet", address)) {
    await solanaRpc("devnet", "requestAirdrop", [address, 100_000_000, { commitment: "finalized" }]);
    for (let poll = 0; poll < 9; poll++) {
      if (await hasFeeBalance("devnet", address)) return address;
      await Bun.sleep(4_000);
    }
    throw new RunError("Devnet funding is pending finalization");
  }
  return address;
}

async function hasFeeBalance(cluster: Cluster, address: string, rpc = solanaRpc): Promise<boolean> {
  const { result } = await rpc(cluster, "getBalance", [address, { commitment: "finalized" }]);
  const value = object(result).value;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new RunError("Invalid signer balance receipt");
  return value >= MEMO_FEE;
}

export async function chooseFundedCluster(addresses: { mainnet?: () => Promise<string>; devnet: () => Promise<string> },
  rpc = solanaRpc): Promise<Cluster> {
  if (addresses.mainnet) {
    const address = await addresses.mainnet();
    const funded = await hasFeeBalance("mainnet", address, rpc).catch(() => {
      throw new RunError("Mainnet signer balance check unavailable");
    });
    if (funded) return "mainnet";
  }
  if (!await hasFeeBalance("devnet", await addresses.devnet(), rpc)) {
    throw new RunError("Devnet signer needs funds before collection");
  }
  return "devnet";
}

export function solanaCommitter(state: string, scheduled: boolean, mainnetAddress: (address: string) => void): Committer {
  const checkWrite = (cluster: Cluster) => {
    if (cluster === "mainnet" && !scheduled) throw new RunError("Mainnet writes require the scheduled collector");
  };
  return {
    chooseCluster: () => chooseFundedCluster({
      mainnet: scheduled ? async () => {
        const { address } = await signerFor(state, "mainnet", true);
        mainnetAddress(address);
        return address;
      } : undefined,
      devnet: async () => (await signerFor(state, "devnet", false)).address,
    }),
    async sign(cluster, memo) {
      checkWrite(cluster);
      const signer = await signerFor(state, cluster, false);
      const { result } = await solanaRpc(cluster, "getLatestBlockhash", [{ commitment: "finalized" }]);
      const value = object(object(result).value);
      if (typeof value.blockhash !== "string" || typeof value.lastValidBlockHeight !== "number") {
        throw new RunError("Invalid blockhash receipt");
      }
      return buildSignedMemo(signer, { blockhash: value.blockhash, lastValidBlockHeight: BigInt(value.lastValidBlockHeight) }, memo);
    },
    async broadcast(cluster, transaction) {
      checkWrite(cluster);
      const { result } = await solanaRpc(cluster, "sendTransaction", [
        transaction.wire, { encoding: "base64", preflightCommitment: "finalized", maxRetries: 0 },
      ]);
      if (result !== transaction.signature) throw new RunError("RPC returned a different transaction signature");
    },
    lookup: lookupMemo,
  };
}

export async function solanaCorsPreflight(cluster: Cluster, origin: string): Promise<boolean> {
  try {
    const response = await fetch(RPC[cluster], {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "content-type" },
      signal: AbortSignal.timeout(12_000), redirect: "error",
    });
    const allowedOrigin = response.headers.get("access-control-allow-origin");
    const methods = (response.headers.get("access-control-allow-methods") ?? "").toUpperCase().split(/[,\s]+/);
    const headers = (response.headers.get("access-control-allow-headers") ?? "").toLowerCase().split(/[,\s]+/);
    return response.ok && (allowedOrigin === "*" || allowedOrigin === origin)
      && (methods.includes("POST") || methods.includes("*"))
      && (headers.includes("content-type") || headers.includes("*"));
  } catch {
    return false;
  }
}
