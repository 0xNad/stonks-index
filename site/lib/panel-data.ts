import "server-only";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MindsPayload } from "../../src/publish/minds";
import type { RecordPayload } from "../../src/publish/record";
import type { SnapshotPayload } from "../../src/publish/snapshot";
import { siteDataDirectory } from "./build-data";

export type { MindsPayload, RecordPayload, SnapshotPayload };

type Payloads = { minds: MindsPayload; record: RecordPayload; snapshot: SnapshotPayload };
type LoadResult<T> = { status: "ready"; data: T; legacy?: true } | { status: "missing" | "error" };
const collections = { minds: ["members"], record: ["models", "picks"], snapshot: ["newNames", "rises", "biggestMoves", "models"] } as const;
const schemas = { minds: "stonks-index/site-minds/2", record: "stonks-index/site-record/3", snapshot: "stonks-index/site-snapshot/1" } as const;

function legacyMinds(data: Record<string, unknown>): MindsPayload {
  const { coverage, members, ...rest } = data as unknown as MindsPayload;
  // Version 1 stored unread answers outside its answered count.
  const counts = members.map(mind => ({ ...mind, coverage: { ...mind.coverage,
    answered: mind.coverage.answered + mind.coverage.unread } }));
  return { ...rest, schema: schemas.minds, members: counts, coverage: coverage && { ...coverage,
    answered: coverage.answered + coverage.unread, activeMembers: counts.filter(mind => mind.coverage.answered > 0).length } };
}

/** Next reads this during static rendering. The browser receives the rendered page. */
export function loadPanelData<Name extends keyof Payloads>(name: Name): LoadResult<Payloads[Name]> {
  try {
    const data = JSON.parse(readFileSync(join(siteDataDirectory(), "site", `${name}.json`), "utf8")) as Record<string, unknown> | null;
    if (name === "minds" && data?.schema === "stonks-index/site-minds/1" && Array.isArray(data.members)) {
      return { status: "ready", legacy: true, data: legacyMinds(data) as Payloads[Name] };
    }
    if (name === "record" && data?.schema === "stonks-index/site-record/2") {
      return { status: "ready", legacy: true, data: { ...data, schema: schemas.record, models: [], picks: [] } as unknown as Payloads[Name] };
    }
    if (data?.schema !== schemas[name] || !collections[name].every(key => Array.isArray(data[key]))) {
      return { status: "error" };
    }
    return { status: "ready", data: data as unknown as Payloads[Name] };
  } catch (error) {
    return { status: (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "error" };
  }
}
