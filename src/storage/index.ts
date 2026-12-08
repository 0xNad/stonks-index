import { AsyncLocalStorage } from "node:async_hooks";
import { closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { dlopen, FFIType } from "bun:ffi";
import { jsonBytes } from "../core/bytes";

import { RunError } from "../core/errors";
export { RunError };

export interface Paths {
  state: string;
  data: string;
  rounds: string;
  proofs: string;
  markets: string;
  journals: string;
  staged: string;
  probe: string;
  plan: string;
}

export function paths(stateDirectory: string, dataDirectory: string): Paths {
  const state = resolve(stateDirectory);
  const data = resolve(dataDirectory);
  const separation = relative(data, state);
  if (separation === "" || !separation.startsWith(".."+"/")) throw new RunError("Private state must be outside the output directory");
  return {
    state, data,
    rounds: join(data, "rounds"),
    proofs: join(data, "proofs"),
    markets: join(state, "market"),
    journals: join(state, "journal"),
    staged: join(state, "staged"),
    probe: join(state, "round-zero.json"),
    plan: join(state, "plan.json"),
  };
}

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function syncDirectory(directory: string): void {
  const fd = openSync(directory, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function sameBytes(path: string, bytes: Uint8Array): boolean {
  return readFileSync(path).equals(bytes);
}

/** Persist complete bytes across crashes. Immutable paths use an atomic no-overwrite link. */
export function writeBytes(path: string, bytes: Uint8Array, immutable = false): void {
  const directory = dirname(path);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (immutable && existsSync(path)) {
    if (!sameBytes(path, bytes)) throw new RunError("Immutable bytes already differ");
    return;
  }
  const temporary = join(directory, `.${crypto.randomUUID()}.tmp`);
  try {
    const fd = openSync(temporary, "wx", 0o600);
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally { closeSync(fd); }

    if (immutable) {
      try { linkSync(temporary, path); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !sameBytes(path, bytes)) throw error;
      }
    } else {
      renameSync(temporary, path);
    }
    syncDirectory(directory);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

export function removeFile(path: string): void {
  unlinkSync(path);
  syncDirectory(dirname(path));
}

export function writeJson(path: string, value: unknown, immutable = false): void {
  writeBytes(path, jsonBytes(value), immutable);
}

export function jsonFiles(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter(name => /^\d{4}-\d{2}-\d{2}\.json$/.test(name)).sort().map(name => join(directory, name));
}

const lockContext = new AsyncLocalStorage<{ directory: string; fd: number }>();

export function writerLockContext() {
  return lockContext.getStore();
}

export class WriterLockBusy extends RunError {}

export async function withWriterLock<T>(directory: string, work: () => Promise<T>): Promise<T> {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const library = process.platform === "darwin" ? "/usr/lib/libSystem.B.dylib" : "libc.so.6";
  const libc = dlopen(library, { flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 } });
  try {
    const fd = openSync(join(directory, "writer.lock"), "a", 0o600);
    try {
      const LOCK_EX = 2;
      const LOCK_NB = 4;
      if (libc.symbols.flock(fd, LOCK_EX | LOCK_NB) !== 0) throw new WriterLockBusy("Collector lock is already held or unavailable");
      return await lockContext.run({ directory, fd }, work);
    } finally { closeSync(fd); }
  } finally { libc.close(); }
}

export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const DAY = 24 * 60 * MINUTE;
export const stamp = (time: number) => new Date(time).toISOString();
export const utcDate = (time: number) => stamp(time).slice(0, 10);
