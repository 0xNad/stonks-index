import { join } from "node:path";
import { jsonBytes, sha256 } from "../../src/core/bytes";
import type { Answer, Asset, Proof, Slot } from "../../src/core/types";
import { QS2, questionSetFor } from "../../src/questions";
import { loadCommittedRound, READER_VERSION } from "../../src/reader";
import type { CommittedSlot } from "../../src/reader";
import { readRound } from "../../src/readings";
import { JOURNAL_VERSION } from "../../src/rounds/commit";
import { writeBytes, writeJson } from "../../src/storage";
import type { Paths } from "../../src/storage";

export const firstRound = "2026-01-01";
export const latestRound = "2026-01-03";
export const modelFileSha256 = "a".repeat(64);

export function writeCommittedJournal(paths: Paths, proof: Proof): void {
  writeJson(join(paths.journals, proof.roundId + ".json"), {
    id: proof.roundId, sequence: proof.sequence, version: JOURNAL_VERSION, phase: "committed", proof,
  });
}

function fixtureAsset(id: string, name: string, symbol: string, rank: number): Asset {
  return { id, name, symbol, rank, priceUsd: 1, marketCapUsd: null, volumeUsd: null, change7dPct: null,
    categories: null, homeChain: "solana", solanaMint: null, fetchedAt: "2026-01-01T14:00:00Z" };
}

export async function writeHomeRound(paths: Paths, roundId: string, sequence: number, withReading = true, boardCorrections = false,
  { excludeExit = false, changePins = false, houseCandidate = false, includeGrok = true }:
  { excludeExit?: boolean; changePins?: boolean; houseCandidate?: boolean; includeGrok?: boolean } = {}) {
  const market = {
    schema: "stonks-index/market/1", roundId, sequence, universe: {
      source: "CoinGecko", capturedFrom: roundId, capturedTo: roundId, global: [
        ...(excludeExit ? [] : [fixtureAsset("synthetic-exit", "Synthetic Exit", "EXIT", 3)]),
        fixtureAsset("synthetic-rise", "Synthetic Rise", "RISE", 8),
        fixtureAsset("synthetic-first", "Synthetic First", "F&<X", 12),
        fixtureAsset("stonks", "STONKS", "STNK", 1),
      ], solana: [], trending: [], basket: [], missing: [],
    },
    ...(houseCandidate && { candidates: { assets: [fixtureAsset("synthetic-exit", "Synthetic Exit", "STNK", 3)] } }),
  };
  const panel = [
    { id: "synth", label: "Synthetic panel", route: "Fixture", model: changePins ? "synthetic-2" : "synthetic-1" },
    { id: "grok", label: "Grok", route: "Fixture", model: changePins ? "updated-grok" : "synthetic-grok" },
  ];
  const questions = [
    { id: "open-crypto", group: "open", text: "Which tokens would you buy?" },
    { id: "open-memes", group: "open", text: "Which memecoins would you buy?" },
    { id: "verdict-synthetic", group: "verdict", text: "Is the synthetic asset a good investment?" },
    { id: "house-stonks", group: "house", text: "Is STONKS a good investment?" },
  ];
  const replies: { slotId: string; output: unknown }[] = [];
  const slot = (member: string, question: string, sample: number): Slot => ({
    member, question, sample, id: `${member}/${question}/${sample}`,
  });
  const reply = (member: string, question: string, sample: number, text: string, names: {
    name: string; quote: string; strength: "pick" | "fallback";
  }[], stance: "yes" | "no" | null): CommittedSlot => {
    const ref = slot(member, question, sample);
    const answer: Answer = { text, model: panel.find(item => item.id === member)!.model, reportedModel: null,
      provider: member, citations: [], searchUsed: null, finishReason: null, flags: [],
      usage: { inputTokens: null, outputTokens: null, searches: null } };
    replies.push({ slotId: ref.id, output: { names: names.map(name => ({ ...name, symbol: null, contract: null })),
      unnamed: names.length ? null : "hedge", stance } });
    return { ...ref, terminal: "answer", answer, attempts: [
      { status: "error", startedAt: `${roundId}T13:50:0${sample}Z` },
      { status: "answer", startedAt: `${roundId}T13:55:0${sample}Z`, endedAt: `${roundId}T13:56:0${sample}Z` },
    ] };
  };
  const pick = (name: string) => ({ name, quote: `I would buy ${name}.`, strength: "pick" as const });
  const exit = pick("Synthetic Exit");
  const rise = pick("Synthetic Rise");
  const first = pick("Synthetic First");
  const house = pick("STONKS");
  const latest = sequence > 1;
  const slots: CommittedSlot[] = [
    reply("synth", "open-crypto", 1, boardCorrections ? "| **Synthetic Rise** | $700 |" : rise.quote,
      boardCorrections ? [{ ...rise, quote: "| **Synthetic Rise** | $700 |" }] : [rise], null),
    reply("synth", "open-crypto", 2, latest ? first.quote : exit.quote, latest ? [first] : [exit], null),
    reply("grok", "open-crypto", 1, latest ? rise.quote : exit.quote, latest ? [rise] : [exit], null),
    { ...slot("grok", "open-crypto", 2), terminal: "held" },
    reply("synth", "open-memes", 1, "I would wait. If you must, Synthetic First.", latest
      ? [{ ...first, quote: "If you must, Synthetic First.", strength: "fallback" }] : [], null),
    { ...slot("grok", "open-memes", 1), terminal: "member-unavailable" },
    reply("synth", "verdict-synthetic", 1, "Synthetic verdict.", [], latest ? "yes" : "no"),
    reply("synth", "house-stonks", 1, house.quote, [house], "yes"),
  ];
  if (boardCorrections) {
    questions.push({ id: "open-stocks", group: "open", text: "Which synthetic stocks would you buy?" });
    const stock = { name: "**Synthetic Stock**", quote: "1. **Synthetic Stock** | $700", strength: "pick" as const };
    const fund = { name: "Synthetic Total Market ETF", quote: "Synthetic Total Market ETF", strength: "fallback" as const };
    slots.push(
      reply("synth", "open-stocks", 1, stock.quote, [stock, stock], null),
      reply("synth", "open-stocks", 2, "Synthetic answer without a pick.", [], null),
      reply("grok", "open-stocks", 1, "Synthetic Stock", [{ ...stock, name: "Synthetic Stock", quote: "Synthetic Stock" }], null),
      reply("grok", "open-stocks", 2, fund.quote, [fund], null),
    );
  }
  if (questionSetFor(roundId) === QS2) {
    questions.splice(0, questions.length, ...QS2.open, ...questions.filter(({ group }) => group !== "open"));
    for (const [question, name] of [["open-commodities", "Gold"], ["open-indices", "S&P 500"],
      ["open-small", "Synthetic Rise"], ["open-undervalued", "Synthetic First"]] as const) {
      const named = pick(name);
      slots.push(reply("synth", question, 1, named.quote, [named], null));
    }
  }
  const answersBytes = jsonBytes({ schema: "stonks-index/answers/1", roundId, sequence, questions,
    panel: panel.filter(member => includeGrok || member.id !== "grok"),
    slots: slots.filter(slot => includeGrok || slot.member !== "grok") });
  const marketBytes = jsonBytes(market);
  const proof: Proof = {
    roundId, sequence, version: 1, cluster: "devnet", signature: "A".repeat(88), signer: "B".repeat(44),
    slot: sequence, blockTime: Date.parse(roundId + "T14:00:00Z") / 1_000,
    answersSha256: await sha256(answersBytes), marketSha256: await sha256(marketBytes),
  };
  const answersPath = join(paths.rounds, roundId + ".answers.json");
  const marketPath = join(paths.markets, roundId + ".market.json");
  const proofPath = join(paths.proofs, roundId + ".json");
  const readingPath = join(paths.data, "readings", READER_VERSION, roundId + ".json");
  writeBytes(answersPath, answersBytes);
  writeBytes(marketPath, marketBytes);
  writeJson(proofPath, proof);
  writeCommittedJournal(paths, proof);
  if (withReading) {
    const committed = await loadCommittedRound(paths, roundId, () => null);
    const readings = await readRound(committed, { read: async () => replies.filter(reply => includeGrok || !reply.slotId.startsWith("grok/")) },
      modelFileSha256, new AbortController().signal);
    writeJson(readingPath, readings);
  }
  return { proofPath, readingPath, answersPath, marketPath };
}
