import { expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import type { RecordPayload } from "../site/lib/panel-data";

// Next resolves this build-only marker. The loader itself still reads the published JSON from disk.
mock.module("server-only", () => ({}));
const { HomeRecord } = await import("../site/lib/home-record");

type Model = RecordPayload["models"][number];
type Horizon = Model["horizons"][number];
const early = (pending = 0, count = 0) => ({ status: "too early", value: null, pending, count }) as const;
const scored = (value: number, count: number) => ({ status: "scored", value, pending: 0, count }) as const;
const horizon = (days: Horizon["days"], assetReturn: Horizon["assetReturn"] = early(4),
  excessReturn: Horizon["excessReturn"] = early(3)): Horizon =>
  ({ days, assetReturn, excessReturn });
const model = (label: string, ...horizons: Horizon[]): Model => ({
  label, horizons, model: label.toLowerCase() + "-test", memberId: label.toLowerCase(), unread: 0,
});

function render(dataDir: string) {
  const prior = process.env.STONKS_SITE_DATA_DIR;
  process.env.STONKS_SITE_DATA_DIR = dataDir;
  try {
    return renderToStaticMarkup(<HomeRecord />);
  } finally {
    if (prior === undefined) delete process.env.STONKS_SITE_DATA_DIR;
    else process.env.STONKS_SITE_DATA_DIR = prior;
  }
}

function renderFixture(models?: RecordPayload["models"]) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "stonks-home-record-"));
  try {
    if (models) {
      mkdirSync(join(dir, "site"));
      const payload: RecordPayload = { schema: "stonks-index/site-record/3", models, picks: [], unreadByRound: {} };
      writeFileSync(join(dir, "site", "record.json"), JSON.stringify(payload));
    }
    return render(dir);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

test("the strip reflects the state of the checked-in record", () => {
  const dir = resolve(import.meta.dir, "../data");
  const { models } = JSON.parse(readFileSync(join(dir, "site", "record.json"), "utf8")) as RecordPayload;
  const html = render(dir);
  const horizons = models.flatMap(model => model.horizons);
  const first = horizons.filter(({ days }) => days === 1).map(({ assetReturn }) => assetReturn);
  const pending = first.reduce((sum, figure) => sum + figure.pending, 0);
  const scored = first.reduce((sum, figure) => sum + figure.count, 0);
  if (horizons.some(({ assetReturn, excessReturn }) => assetReturn.value !== null || excessReturn.value !== null)) {
    expect(html).toContain("<ul");
  } else if (scored) {
    expect(html).toContain(`· ${pending} pending at 1 day.`);
  } else if (pending) {
    expect(html).toContain(`${pending} ${pending === 1 ? "pick is" : "picks are"} waiting for their first result.`);
    expect(html).not.toContain("<ul");
  } else {
    expect(html).toBe("");
  }
});

test("a fully pending record shows a single one-day asset count and links to Record", () => {
  const html = renderFixture([
    model("Alpha", horizon(1, early(2)), horizon(3, early(2)), horizon(7, early(2))),
    model("Beta", horizon(1, early(5)), horizon(3, early(5)), horizon(7, early(5))),
  ]);
  expect(html).toMatch(/<a href="\/record\/?">How the picks did<\/a>/);
  expect(html).toContain("<p>7 picks are waiting for their first result.</p>");
  expect(html).not.toContain("<ul");
});

test("the home strip uses Record's percentage and percentage-point formats with each scored count", () => {
  const html = renderFixture([
    model("Alpha", horizon(1), horizon(3, scored(-0.0274, 35), scored(0.0134, 31)), horizon(7)),
  ]);
  expect(html).toContain("alpha-test · 3 days");
  expect(html).toContain("-2.7% average asset return (35 picks scored)");
  expect(html).toContain("+1.3 pp vs benchmark (31 picks scored)");
  expect(html).not.toContain("1 day");
  expect(html).not.toContain("7 days");
  expect(html).not.toContain("pending");
});

test("each model version uses its shortest measured horizon, even if the payload is out of order", () => {
  const html = renderFixture([
    model("Alpha", horizon(7, scored(0.81, 32)), horizon(1, scored(0, 40), scored(-0.01, 33))),
    { ...model("Alpha", horizon(7, scored(0.72, 32)), horizon(1), horizon(3, scored(0.04, 35))), model: "alpha-test-v2" },
    model("Beta", horizon(1), horizon(3), horizon(7)),
  ]);
  expect(html).toContain("alpha-test · 1 day");
  expect(html).toContain("0% average asset return (40 picks scored)");
  expect(html).toContain("-1 pp vs benchmark (33 picks scored)");
  expect(html).toContain("alpha-test-v2 · 3 days");
  expect(html).toContain("4% average asset return (35 picks scored)");
  expect(html).not.toContain("7 days");
  expect(html).not.toContain("beta-test");
});

test("a benchmark result from a longer horizon never fills in a missing result at the chosen horizon", () => {
  const html = renderFixture([model("Alpha", horizon(1, scored(0.02, 33), early(1, 29)),
    horizon(3, scored(0.03, 35), scored(0.01, 30)))]);
  expect(html).toContain("2% average asset return (33 picks scored)");
  expect(html).not.toContain("vs benchmark");
  expect(html).not.toContain("3 days");
});

test("the waiting line distinguishes scored picks below the threshold from picks still pending", () => {
  const html = renderFixture([model("Alpha", horizon(1, early(2, 1)), horizon(3, early(3)), horizon(7, early(3)))]);
  expect(html).toContain("<p>Too early. 1 pick scored · 2 pending at 1 day.</p>");
  expect(html).not.toContain("<ul");
});

test("the strip stays hidden without a record or without any pick counts", () => {
  expect(renderFixture()).toBe("");
  expect(renderFixture([])).toBe("");
  expect(renderFixture([model("Alpha", horizon(1, early(), early()))])).toBe("");
});
