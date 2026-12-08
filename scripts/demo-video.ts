import { accessSync, closeSync, constants, mkdirSync, mkdtempSync, openSync, realpathSync,
  renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fps, h264Arguments, height, runDemoVideo, width } from "../src/demo-video";
import { startChrome } from "./demo-video-chrome";

function executable(path: string) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function prepareEncoder(ffmpeg: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const list = Bun.spawnSync([ffmpeg, "-hide_banner", "-encoders"], { stdout: "pipe", stderr: "inherit" });
  if (!list.success) throw new Error("ffmpeg could not list its encoders");
  const codec = h264Arguments(list.stdout.toString());

  return async (frames: string, output: string) => {
    signal.throwIfAborted();
    const directory = dirname(output);
    mkdirSync(directory, { recursive: true });
    const staging = mkdtempSync(join(directory, ".stonks-demo-"));
    try {
      const movie = join(staging, basename(output));
      const child = Bun.spawn([
        ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin",
        "-f", "mjpeg", "-framerate", String(fps), "-i", frames, "-an",
        "-vf", `scale=${width}:${height}:flags=lanczos:out_range=tv,setsar=1`,
        ...codec, "-pix_fmt", "yuv420p", "-color_range", "tv", "-movflags", "+faststart", movie,
      ], { stdio: ["ignore", "ignore", "inherit"], signal });
      const status = await child.exited;
      signal.throwIfAborted();
      if (status !== 0) throw new Error(`ffmpeg failed with exit code ${status}`);
      renameSync(movie, output);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  };
}

if (import.meta.main) {
  const controller = new AbortController();
  const { signal } = controller;
  const interrupt = () => controller.abort(new Error("Recording interrupted"));
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  try {
    const output = await runDemoVideo({ home: homedir(), env: process.env }, {
      now: () => new Date(),
      which: name => Bun.which(name),
      executable,
      makeWorkspace: () => mkdtempSync(join(realpathSync(tmpdir()), "stonks-demo-video-")),
      removeWorkspace: path => rmSync(path, { recursive: true, force: true }),
      openFrames: path => {
        const fd = openSync(path, "wx");
        return { write: frame => writeFileSync(fd, frame), close: () => closeSync(fd) };
      },
      startChrome: (path, profile) => startChrome(path, profile, signal),
      prepareEncoder: ffmpeg => prepareEncoder(ffmpeg, signal),
      log: line => console.log(line),
    });
    console.log(`Saved ${basename(output)}`);
  } catch (error) {
    console.error(`Demo video failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }
}
