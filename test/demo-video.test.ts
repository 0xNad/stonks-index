import { afterEach, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync,
  rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ffmpegPath, fps, h264Arguments, outputName, planTour, runDemoVideo, tour } from "../src/demo-video";
import type { DemoVideoPorts } from "../src/demo-video";

test("the tour validates with readable captions and fits the three-minute limit", () => {
  expect(tour[0]?.caption).toBe(
    "Stonks Index turns daily AI answers into a board traders can compare.");
  expect(tour.at(-1)?.caption).toBe("The result shows whether the check could confirm the published answers.");
  expect(tour.every(({ caption }) => !/\p{Nd}/u.test(caption))).toBe(true);
  expect(tour.every(({ caption, seconds }) => caption.length < 90 && seconds >= 5)).toBe(true);
  const duration = tour.reduce((sum, step) => sum + step.seconds, 0);
  expect(duration).toBeLessThanOrEqual(180);
  expect(() => planTour(tour)).not.toThrow();
});

test("the planner rejects invalid bookends, digits, caption lengths and durations", () => {
  const edit = (index: number, patch: Partial<typeof tour[number]>) =>
    tour.map((step, position) => position === index ? { ...step, ...patch } : step);
  expect(() => planTour(edit(0, { caption: "Opening" }))).toThrow("opening and closing");
  expect(() => planTour(edit(tour.length - 1, { caption: "Closing" }))).toThrow("opening and closing");
  expect(() => planTour(edit(1, { caption: "Round 3" }))).toThrow("caption");
  expect(() => planTour(edit(1, { caption: "a".repeat(90) }))).toThrow("caption");
  expect(() => planTour(edit(1, { seconds: -2 }))).toThrow("duration");
  expect(() => planTour(edit(1, { seconds: 180 }))).toThrow("at most 180 seconds");
});

test("the basket leads into Jupiter's original answer, with Visibility and Record before Proof", () => {
  const jupiter = "/assets/jupiter-exchange-solana/";
  const pages = tour.map(({ route, action }) => action.kind === "click" ? action.to ?? route : route);
  expect(pages.filter((page, index) => page !== pages[index - 1])).toEqual([
    "/", jupiter, "/visibility/", "/record/", "/proof/",
  ]);
  const finding = pages.indexOf(jupiter);
  const basket = tour[finding - 1]?.action;
  expect(basket?.kind === "scroll" && "target" in basket && basket.target.selector).toContain('[aria-labelledby="basket"]');
  const lead = tour[finding]?.action;
  expect(lead?.kind === "scroll" && "target" in lead && lead.target.selector).toContain("#asset-read");
  const answer = tour[pages.lastIndexOf(jupiter)]?.action;
  const quote = answer?.kind === "click" ? answer.target.within : undefined;
  expect(typeof quote === "object" && quote.selector).toContain('[data-question="open-solana"][data-strength="pick"]');
  expect(typeof quote === "object" && quote.text).toBe("GPT ·");
  expect(tour.at(-1)?.action.kind).toBe("wait-for-proof");
});

test("all tour routes and link destinations have Next app pages", () => {
  const app = resolve(import.meta.dir, "../site/app");
  const routes = new Set(tour.flatMap(({ route, action }) =>
    action.kind === "click" && action.to ? [route, action.to] : [route]));
  for (const route of routes) {
    let directory = app;
    for (const segment of new URL(route, "https://example.test").pathname.split("/").filter(Boolean)) {
      const directories = readdirSync(directory, { withFileTypes: true })
        .filter(entry => entry.isDirectory()).map(entry => entry.name);
      const match = directories.includes(segment) ? segment : directories.find(name => /^\[\w+\]$/.test(name));
      expect(match).toBeDefined();
      directory = join(directory, match!);
    }
    expect(existsSync(join(directory, "page.tsx"))).toBe(true);
  }
});

test("the frame plan is contiguous at thirty frames per second", () => {
  expect(fps).toBe(30);
  let end = 0;
  for (const step of planTour(tour)) {
    expect(step.startFrame).toBe(end);
    expect(step.frameCount).toBe(step.seconds * 30);
    end += step.frameCount;
  }
  expect(end).toBe(4_170);
});

test("ffmpeg lookup prefers PATH and falls back to the executable in HOME", () => {
  const fallback = join("/example/home", ".local", "bin", "ffmpeg");
  expect(ffmpegPath("/example/home", name => `/custom/bin/${name}`, () => false)).toBe("/custom/bin/ffmpeg");
  expect(ffmpegPath("/example/home", () => null, path => path === fallback)).toBe(fallback);
  expect(() => ffmpegPath("/example/home", () => null, () => false)).toThrow("ffmpeg was not found");
});

test("the filename uses the UTC date across local midnight", () => {
  expect(outputName(new Date("2026-12-03T23:15:00-03:00"))).toBe("stonks-index-demo-2026-12-04.mp4");
});

test("the encoder plan supports ffmpeg builds with Apple's H.264 encoder", () => {
  const videoToolbox = " V....D h264_videotoolbox    VideoToolbox H.264 Encoder (codec h264)";
  const x264 = " V....D libx264             libx264 H.264 (codec h264)";
  expect(h264Arguments(videoToolbox)).toEqual(["-c:v", "h264_videotoolbox", "-allow_sw", "1", "-b:v", "1500k"]);
  expect(h264Arguments(videoToolbox + "\n" + x264)).toEqual(["-c:v", "libx264", "-preset", "medium", "-crf", "25"]);
  expect(() => h264Arguments(" V....D mjpeg")).toThrow("ffmpeg needs");
});

const fixtures: string[] = [];
afterEach(() => {
  for (const fixture of fixtures.splice(0)) rmSync(fixture, { recursive: true, force: true });
});

function fixture(failure?: "navigate" | "capture" | "encode") {
  const home = mkdtempSync(join(realpathSync(tmpdir()), "stonks-demo-test-"));
  fixtures.push(home);
  const workspace = join(home, "work");
  const frames = join(workspace, "frames.mjpeg");
  const output = join(home, "video", "stonks-index-demo-2026-12-04.mp4");
  const events: string[] = [];
  const logs: string[] = [];
  const frameCounts: number[] = [];
  const captions: string[] = [];
  let overlay = false;
  const ports: DemoVideoPorts = {
    now: () => new Date("2026-12-04T00:30:00Z"),
    which: () => null,
    executable: path => [join(home, ".local/bin/ffmpeg"), "/example/chrome"].includes(path),
    makeWorkspace: () => {
      mkdirSync(workspace);
      return workspace;
    },
    removeWorkspace: path => {
      events.push("remove");
      rmSync(path, { recursive: true, force: true });
    },
    openFrames: path => {
      writeFileSync(path, "");
      return { write: jpeg => appendFileSync(path, jpeg), close: () => { events.push("close frames"); } };
    },
    startChrome: (path, profile) => {
      expect(path).toBe("/example/chrome");
      expect(profile).toBe(join(workspace, "profile"));
      mkdirSync(profile);
      return {
        async navigate(url) {
          expect(url.origin).toBe("https://example.test");
          expect(overlay).toBe(false);
          if (failure === "navigate") throw new Error(failure);
        },
        async act() { expect(overlay).toBe(false); },
        async caption(text) {
          overlay = text !== null;
          if (text !== null) captions.push(text);
        },
        async capture(count, write) {
          expect(overlay).toBe(true);
          frameCounts.push(count);
          write(new Uint8Array([0]));
          if (failure === "capture") throw new Error(failure);
        },
        async stop() { events.push("stop Chrome"); },
      };
    },
    prepareEncoder(ffmpeg) {
      expect(ffmpeg).toBe(join(home, ".local/bin/ffmpeg"));
      return async (input, target) => {
        events.push("encode");
        expect(input).toBe(frames);
        expect(existsSync(input)).toBe(true);
        expect(target).toBe(output);
        if (failure === "encode") throw new Error(failure);
      };
    },
    log: line => { logs.push(line); },
  };
  const env = {
    STONKS_DEMO_DIR: join(home, "video"), STONKS_CHROME: "/example/chrome", STONKS_SITE_ORIGIN: "https://example.test",
  };
  return { run: () => runDemoVideo({ home, env }, ports), events, frameCounts, captions, logs, output, workspace };
}

test("the runner captures each planned scene, stops Chrome and removes scratch files on success", async () => {
  const demo = fixture();
  await expect(demo.run()).resolves.toBe(demo.output);
  expect(demo.frameCounts).toEqual(planTour(tour).map(step => step.frameCount));
  expect(demo.captions).toEqual(tour.map(step => step.caption));
  expect(demo.logs).toHaveLength(tour.length);
  expect(demo.events).toEqual(["stop Chrome", "close frames", "encode", "remove"]);
  expect(existsSync(demo.workspace)).toBe(false);
});

test.each(["navigate", "capture", "encode"] as const)("the runner stops Chrome and cleans up on %s failure", async failure => {
  const demo = fixture(failure);
  await expect(demo.run()).rejects.toThrow(failure);
  const expected = ["stop Chrome", "close frames", ...(failure === "encode" ? ["encode"] : []), "remove"];
  expect(demo.events).toEqual(expected);
  expect(existsSync(demo.workspace)).toBe(false);
});
