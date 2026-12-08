import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { RunError } from "../core/errors";
import { coinGecko } from "../market/adapters/coingecko";
import { coinGeckoOnchain } from "../market/adapters/coingecko-onchain";
import type { MarketData, MarketRegistry } from "../market";
import { isToolId } from "../panel/catalog";
import { readPilot, replayReceipt } from "../panel/adapters/replay";
import { decodeMemo, lookupMemo, setupDevnet, solanaCommitter, solanaCorsPreflight, solanaRpc } from "../proof/adapters/solana";
import { memoText } from "../proof";
import { publish } from "../publish";
import { proofFile, verifyRound } from "../proof/verify";
import { createReader1 } from "../reader";
import { LIVE_RUNTIME, collect } from "../rounds/collector";
import { rehearse } from "../rounds/rehearsal";
import type { Guard } from "../guard";
import type { PanelPlan } from "../rounds/usage";
import { addedQuestions, questionSet } from "../questions";
import { paths, readJson, withWriterLock } from "../storage";
import { assertPrivateState, collectorGuard, livePanel, profilePreview } from "./panel";
import { coverDailyRound, coverPendingDailyRounds, readDailyRound, readPendingDailyRounds, resolveDailyRoundAgain, scoreDailyRounds } from "./pipeline";

/** A basket-choosing capture has no round window. On the keyless tier its walk can need dozens of calls 20 s apart. */
const BASKET_CAPTURE_MS = 30 * 60_000;

function print(receipt: unknown): void {
  console.log(JSON.stringify(receipt));
}

function liveOnly(): void {
  if (process.platform !== "darwin" || process.env.STONKS_LIVE !== "1") {
    throw new RunError("Live commands require STONKS_LIVE=1 on the Mac mini");
  }
}

function coinGeckoKey(): string {
  const path = join(homedir(), ".config", "coingecko", "key");
  if (!existsSync(path)) throw new RunError(`CoinGecko key is unavailable on the mini`);
  if (!statSync(path).isFile()) throw new RunError(`CoinGecko key path must be a file`);
  const value = readFileSync(path, "utf8").trim();
  if (!value) throw new RunError(`CoinGecko key file is empty`);
  return value;
}

function lazyMarket(): MarketData & Pick<MarketRegistry, "priceHistory" | "priceRange" | "coinDetails"> {
  let instance: ReturnType<typeof coinGecko> | undefined;
  const get = () => {
    const tier = process.env.STONKS_COINGECKO_TIER || "demo";
    if (tier !== "public" && tier !== "demo" && tier !== "pro") throw new RunError("CoinGecko tier must be public, demo or pro");
    return instance ??= coinGecko(tier === "public" ? { tier } : { tier, key: coinGeckoKey() });
  };
  return {
    get captureBudgetMs() { return get().captureBudgetMs; },
    capture: (...args) => get().capture(...args), candidates: (...args) => get().candidates(...args),
    priceHistory: (...args) => get().priceHistory(...args),
    priceRange: (...args) => get().priceRange(...args),
    coinDetails: (...args) => get().coinDetails(...args),
  };
}

function onlyArg(values: string[], usage: string): string {
  if (values.length !== 1 || values[0]!.startsWith("-")) throw new RunError(usage);
  return values[0]!;
}

async function main(command: string | undefined, args: string[]): Promise<number> {
  const output = paths(process.env.STONKS_STATE_DIR || join(homedir(), ".local", "state", "stonks-index"),
    process.env.STONKS_DATA_DIR || "data");
  const privateRehearsal = paths(join(output.state, "rehearsal-state"), join(output.state, "rehearsal-output"));
  const forRound = (id: string) => id.startsWith("rehearsal-") ? privateRehearsal : output;

  if (command === "replay") {
    try {
      const pilot = readPilot(onlyArg(args, "Usage: bun run replay -- <pilot.json>"));
      const receipt = await replayReceipt(pilot);
      print(receipt);
      return receipt.failed ? 1 : 0;
    } catch {
      print({ passed: 0, failed: 1 });
      return 1;
    }
  }
  if (command === "verify") {
    const rpc = args.includes("--rpc");
    const roundId = onlyArg(args.filter(arg => arg !== "--rpc"), "Usage: bun run verify -- <round-id> [--rpc]");
    if (rpc) liveOnly();
    const verification = await verifyRound(forRound(roundId), roundId, rpc ? lookupMemo : undefined);
    print(verification);
    return verification.ok ? 0 : 1;
  }

  if (command === "publish") {
    if (args.length) throw new RunError("Usage: bun run publish");
    assertPrivateState(output);
    let guard: Guard | undefined;
    const receipt = await withWriterLock(output.state, () =>
      publish(output, fields => (guard ??= collectorGuard(output))(fields)));
    print(receipt);
    return 0;
  }
  if (command === "sandbox-profile") {
    if (args.length) throw new RunError("Usage: bun run sandbox-profile");
    process.stdout.write(profilePreview());
    return 0;
  }
  liveOnly();
  assertPrivateState(output);
  if (command === "read") {
    const usage = "Usage: bun run read -- <round-id> [--resolve-again] | bun run read -- --pending";
    const pending = args.length === 1 && args[0] === "--pending";
    const resolveAgain = args.at(-1) === "--resolve-again";
    const roundId = pending ? undefined : onlyArg(resolveAgain ? args.slice(0, -1) : args, usage);
    const inputs = { guard: collectorGuard(output), lookup: lookupMemo };
    const signal = new AbortController().signal;
    return withWriterLock(output.state, async () => {
      if (roundId !== undefined && resolveAgain) {
        print(await resolveDailyRoundAgain(output, roundId, inputs, signal));
        return 0;
      }
      const panel = livePanel(output, LIVE_RUNTIME);
      await panel.recoverRoundBindings();
      const reader = createReader1(() => {
        const provider = panel.readerModel();
        return { ask(member, prompt, signal) {
          return provider.ask(member, prompt, AbortSignal.any([signal, AbortSignal.timeout(60_000)]));
        } };
      });
      if (roundId === undefined) return readPendingDailyRounds(output, inputs, reader, signal, print);
      print(await readDailyRound(output, roundId, inputs, reader, signal));
      return 0;
    });
  }
  const panel = livePanel(output, LIVE_RUNTIME);
  switch (command) {
    case "panel-preflight": {
      const tool = onlyArg(args, "Usage: bun run panel-preflight -- <claude|gpt|grok|gemini>");
      if (!isToolId(tool)) throw new RunError("Unknown panel tool");
      // Validate the local privacy configuration before making any calls.
      collectorGuard(output);
      const result = await withWriterLock(output.state, async () => {
        await panel.recoverBindings();
        return panel.check(tool);
      });
      print(result);
      return result.passed ? 0 : 1;
    }
    case "round-zero": {
      const usage = "Usage: bun run round-zero [-- --refresh | -- --admit <claude|gpt|grok|gemini>]";
      const admit = args[0] === "--admit" ? onlyArg(args.slice(1), usage) : undefined;
      if (admit !== undefined && !isToolId(admit)) throw new RunError("Unknown panel tool");
      if (admit === undefined && args.length && (args.length !== 1 || args[0] !== "--refresh")) {
        throw new RunError(usage);
      }
      if (admit === undefined) collectorGuard(output);
      const result = await withWriterLock(output.state, async () => {
        await panel.recoverBindings();
        if (admit) return panel.admit(admit);
        return panel.load(args[0] === "--refresh", () => {
          const market = lazyMarket();
          return market.capture([], AbortSignal.timeout(BASKET_CAPTURE_MS));
        });
      });
      print(result);
      return 0;
    }
    case "setup-devnet": {
      if (args.length && (args.length !== 1 || args[0] !== "--airdrop")) throw new RunError("Usage: bun run setup-devnet [-- --airdrop]");
      const publicKey = await withWriterLock(output.state, () => setupDevnet(output.state, args[0] === "--airdrop"));
      print({ cluster: "devnet", publicKey });
      return 0;
    }
    case "market-check": {
      if (args.length) throw new RunError("Usage: bun run market-check");
      const source = lazyMarket();
      const market = await source.capture([], AbortSignal.timeout(BASKET_CAPTURE_MS));
      print({
        globalCount: market.global.length, solanaCount: market.solana.length, trendingCount: market.trending.length,
        eligibleBasket: market.basket.map(asset => asset.id), missing: market.missing,
      });
      return market.basket.length === 6 && market.global.length === 500
        && market.solana.length === 250 && market.trending.length > 0 ? 0 : 1;
    }
    case "collect": {
      if (args.length && (args.length !== 1 || args[0] !== "--scheduled")) throw new RunError("Usage: bun run collect [-- --scheduled]");
      const committer = solanaCommitter(output.state, args[0] === "--scheduled", publicKey => print({ cluster: "mainnet", publicKey }));
      let guard: Guard | undefined;
      const receipts = await collect(output, {
        models: panel.models, market: lazyMarket(), committer, runtime: LIVE_RUNTIME,
        recoverBindings: panel.recoverRoundBindings,
        openFirstRoundEarly: args[0] !== "--scheduled",
        guard: fields => (guard ??= collectorGuard(output))(fields),
        async onOpening(plan, sequence, claimedAt, closesAt) {
          guard = collectorGuard(output);
          print({ capacity: await panel.launchCapacity(plan, sequence, claimedAt, closesAt) });
        },
      });
      for (const receipt of receipts) print(receipt);
      if (receipts.some(receipt => receipt.status === "committed" || receipt.status === "already-committed" || receipt.status === "gap")
        && existsSync(output.plan)) {
        const due = panel.dueFor(readJson<PanelPlan>(output.plan));
        if (due.length) print({ remeasure: due });
      }
      return receipts.some(receipt => receipt.status === "pending" || receipt.status === "gap" || receipt.status === "outside-window") ? 1 : 0;
    }
    case "score": {
      if (args.length) throw new RunError("Usage: bun run score");
      const inputs = { guard: collectorGuard(output), lookup: lookupMemo };
      const receipt = await withWriterLock(output.state, () =>
        scoreDailyRounds(output, inputs, lazyMarket(), LIVE_RUNTIME.now(), new AbortController().signal));
      print(receipt);
      return receipt.status === "partial" ? 1 : 0;
    }
    case "coverage": {
      const roundId = args.length ? onlyArg(args, "Usage: bun run coverage -- [<round-id>]") : undefined;
      const inputs = { guard: collectorGuard(output), lookup: lookupMemo };
      const receipts = await withWriterLock(output.state, async () => {
        const market = lazyMarket();
        const source = coinGeckoOnchain();
        const signal = new AbortController().signal;
        return roundId ? [await coverDailyRound(output, roundId, inputs, market, source, LIVE_RUNTIME.now, signal)]
          : coverPendingDailyRounds(output, inputs, market, source, LIVE_RUNTIME.now, signal);
      });
      for (const receipt of receipts) print(receipt);
      return receipts.some(receipt => receipt.exitCode !== 0) ? 1 : 0;
    }
    case "rehearse": {
      const pilot = readPilot(onlyArg(args, "Usage: bun run rehearse -- <pilot.json>"));
      const committer = solanaCommitter(output.state, false, () => {});
      const receipt = await rehearse(output, privateRehearsal, pilot, committer);
      print(receipt);
      return receipt.status === "finalized" ? 0 : 1;
    }
    case "question-trial": {
      const set = questionSet(onlyArg(args, "Usage: bun run question-trial -- <question-set-id>"));
      if (!set || !addedQuestions(set).length) throw new RunError("The question trial needs a set that adds open questions");
      // The trial shares the mini's sign-ins with rounds, so it takes the collector lock; its report stays private.
      const report = await withWriterLock(output.state, async () => {
        await panel.recoverBindings();
        return panel.trial(set, privateRehearsal.state);
      });
      print({ set: report.set, members: report.members, calls: report.calls.length,
        answers: report.calls.filter(call => call.answer).length });
      return 0;
    }
    case "probe-rpc": {
      const roundId = onlyArg(args, "Usage: bun run probe-rpc -- <round-id>");
      const proof = proofFile(forRound(roundId).proofs, roundId);
      const origin = new URL(process.env.STONKS_RPC_ORIGIN || "http://localhost:3000").origin;
      const preflight = await solanaCorsPreflight(proof.cluster, origin);
      const response = await solanaRpc(proof.cluster, "getTransaction", [
        proof.signature, { commitment: "finalized", encoding: "json", maxSupportedTransactionVersion: 0 },
      ], origin);
      const memo = decodeMemo(response.result, proof.signature);
      const allowedOrigin = response.cors === "*" || response.cors === origin;
      const matches = memo.memo === memoText(proof) && memo.signer === proof.signer
        && memo.slot === proof.slot && memo.blockTime === proof.blockTime;
      print({ roundId, cluster: proof.cluster, matches, allowedOrigin, preflight });
      return matches && allowedOrigin && preflight ? 0 : 1;
    }
    default:
      throw new RunError("Unknown Stonks Index command");
  }
}

const [command, ...args] = process.argv.slice(2);
try {
  process.exitCode = await main(command, args[0] === "--" ? args.slice(1) : args);
} catch (error) {
  // SDK exceptions can carry request headers, URLs or response text.
  console.error(error instanceof RunError ? error.message : "The operation failed before completing its receipt");
  process.exitCode = 1;
}
