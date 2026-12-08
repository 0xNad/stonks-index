import { memoText } from "../../src/proof";
import { lookupMemo } from "../../src/proof/adapters/solana-read";
import { parseProof, verifyBytes } from "../../src/proof/verify-bytes";
import { proofFiles, proofFilesUrl } from "./proof-files";

async function publicFile(path: string) {
  const response = await fetch(proofFilesUrl + path, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error("Public round file unavailable");
  return response;
}

export async function verifyInBrowser(roundId: string, marketFile?: Blob) {
  const files = proofFiles(roundId);
  const [receipt, answers, market] = await Promise.all([
    publicFile(files.proof).then(file => file.text()),
    publicFile(files.answers).then(file => file.arrayBuffer()),
    marketFile?.arrayBuffer(),
  ]);
  const proof = parseProof(receipt, roundId);
  const verification = await verifyBytes(proof, answers, market, (cluster, signature) =>
    lookupMemo(cluster, signature).catch(() => ({ status: "unavailable" })));
  return { proof, verification, expectedMemo: memoText(proof) };
}
