import { join, resolve } from "node:path";

import { demoPlan } from "../core/demo-tour";
import type { Action } from "../core/demo-tour";

export { closingCaption, fps, openingCaption, planTour, tour } from "../core/demo-tour";
export type { Action, Step, Target } from "../core/demo-tour";

export const width = 1280;
export const height = 720;
export const deviceScale = 2;
const liveOrigin = "https://stonks-index.vercel.app";

export function ffmpegPath(home: string, which: (name: string) => string | null, executable: (path: string) => boolean) {
  const found = which("ffmpeg");
  if (found) return found;
  const fallback = join(home, ".local", "bin", "ffmpeg");
  if (executable(fallback)) return fallback;
  throw new Error("ffmpeg was not found on PATH or in $HOME/.local/bin");
}

export function h264Arguments(encoderList: string) {
  const encoders = new Set(Array.from(encoderList.matchAll(/^\s*V[A-Z.]{5}\s+(\S+)/gm), match => match[1]));
  if (encoders.has("libx264")) return ["-c:v", "libx264", "-preset", "medium", "-crf", "25"];
  if (encoders.has("h264_videotoolbox")) {
    return ["-c:v", "h264_videotoolbox", "-allow_sw", "1", "-b:v", "1500k"];
  }
  throw new Error("ffmpeg needs libx264 or h264_videotoolbox to encode the demo");
}

export function outputName(date: Date) {
  return `stonks-index-demo-${date.toISOString().slice(0, 10)}.mp4`;
}

type FrameWriter = (jpeg: Uint8Array) => void;
export interface DemoChrome {
  navigate(url: URL): Promise<void>;
  act(action: Action, origin: string): Promise<void>;
  caption(text: string | null): Promise<void>;
  capture(frameCount: number, write: FrameWriter): Promise<void>;
  stop(): Promise<void>;
}

export interface DemoVideoPorts {
  now(): Date;
  which(name: string): string | null;
  executable(path: string): boolean;
  makeWorkspace(): string;
  removeWorkspace(path: string): void;
  openFrames(path: string): { write: FrameWriter; close(): void };
  startChrome(executable: string, profile: string): DemoChrome;
  prepareEncoder(ffmpeg: string): (frames: string, output: string) => Promise<void>;
  log(message: string): void;
}

export async function runDemoVideo(
  { home, env }: { home: string; env: Readonly<Record<string, string | undefined>> },
  ports: DemoVideoPorts,
) {
  const site = URL.parse(env.STONKS_SITE_ORIGIN?.trim() || liveOrigin);
  if (!site || !["http:", "https:"].includes(site.protocol) || site.href !== site.origin + "/") {
    throw new Error("STONKS_SITE_ORIGIN must be an HTTP(S) origin");
  }
  const ffmpeg = ffmpegPath(home, ports.which, ports.executable);
  const chromePath = env.STONKS_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (!ports.executable(chromePath)) throw new Error("Google Chrome is unavailable. Set STONKS_CHROME to its executable.");
  const encode = ports.prepareEncoder(ffmpeg);
  const directory = env.STONKS_DEMO_DIR || join(home, ".local", "share", "stonks-index", "demo");
  const output = resolve(directory, outputName(ports.now()));

  const workspace = ports.makeWorkspace();
  const frames = join(workspace, "frames.mjpeg");
  try {
    const file = ports.openFrames(frames);
    try {
      const chrome = ports.startChrome(chromePath, join(workspace, "profile"));
      let route: string | undefined;
      try {
        for (const [index, step] of demoPlan.entries()) {
          const label = `Demo step ${index + 1}/${demoPlan.length} ${step.route} ${step.action.kind} (${step.seconds}s)`;
          const { action } = step;
          try {
            if (route !== undefined) await chrome.caption(null);
            if (route !== step.route || action.kind === "load") await chrome.navigate(new URL(step.route, site));
            await chrome.act(action, site.origin);
            route = action.kind === "click" ? action.to ?? step.route : step.route;
            await chrome.caption(step.caption);
            await chrome.capture(step.frameCount, file.write);
            ports.log(`${label} — recorded`);
          } catch (error) {
            ports.log(`${label} — failed`);
            throw error;
          }
        }
      } finally {
        await chrome.stop();
      }
    } finally {
      file.close();
    }
    await encode(frames, output);
    return output;
  } finally {
    ports.removeWorkspace(workspace);
  }
}
