import { existsSync } from "node:fs";
import { join } from "node:path";
import { RunError } from "../core/errors";
import type { PilotReplay } from "../panel";
import type { Committer } from "../proof";
import { SECOND, readJson, utcDate, withWriterLock, writeJson } from "../storage";
import type { Paths } from "../storage";
import { JOURNAL_VERSION, advanceCommit, stageCommit } from "./commit";
import type { CommitState } from "./commit";

export async function rehearse(root: Paths, output: Paths, replay: PilotReplay, committer: Committer) {
  return withWriterLock(root.state, async () => {
    const journal = join(output.state, "memo.json");
    let state: CommitState;
    if (existsSync(journal)) {
      state = readJson<CommitState>(journal);
      if (state?.version !== JOURNAL_VERSION) {
        writeJson(join(output.state, "needs-lead.json"), { reason: "needs-lead-journal-version" });
        throw new RunError("Rehearsal journal version needs the lead");
      }
    } else {
      if (await committer.chooseCluster() !== "devnet") throw new RunError("Rehearsal requires devnet");
      const pilot = await replay.serialize();
      if (pilot.failed || pilot.passed !== 54) throw new RunError("Pilot replay coordinates did not pass");
      const roundId = "rehearsal-" + utcDate(Date.now());
      const identity = await stageCommit(output, roundId, 1, pilot.answers, pilot.market);
      state = { version: JOURNAL_VERSION, cluster: "devnet", identity };
      writeJson(journal, state);
    }
    if (state.cluster !== "devnet") throw new RunError("Rehearsal requires devnet");
    const proof = await advanceCommit(output, state, committer, () => writeJson(journal, state), {
      count: 9, delay: () => Bun.sleep(4 * SECOND),
    });
    return { roundId: state.identity!.roundId, status: proof ? "finalized" : "pending", proof };
  });
}
