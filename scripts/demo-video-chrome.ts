import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deviceScale, fps, height, width } from "../src/demo-video";
import type { Action, DemoChrome, Target } from "../src/demo-video";

type Reply = {
  id?: number;
  result?: unknown;
  error?: { message: string };
  method?: string;
  sessionId?: string;
  params?: { data: string; sessionId: number };
};

class DevTools {
  private nextId = 0;
  private pending = new Map<number, (error?: Error, result?: unknown) => void>();
  onFrame?: (frame: string) => void;

  private constructor(private socket: WebSocket) {
    socket.addEventListener("message", ({ data }) => {
      const { id, result, error, method, params, sessionId } = JSON.parse(String(data)) as Reply;
      if (id !== undefined) this.pending.get(id)?.(error ? new Error(error.message) : undefined, result);
      if (method === "Page.screencastFrame" && params && sessionId) {
        this.onFrame?.(params.data);
        void this.send("Page.screencastFrameAck", { sessionId: params.sessionId }, sessionId).catch(() => {});
      }
    });
    const disconnected = () => {
      for (const complete of this.pending.values()) complete(new Error("Chrome DevTools disconnected"));
    };
    socket.addEventListener("close", disconnected);
    socket.addEventListener("error", disconnected);
  }

  static async connect(url: string) {
    const socket = new WebSocket(url);
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Chrome DevTools WebSocket did not open")), 5_000);
        socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
        socket.addEventListener("error", () => {
          clearTimeout(timer);
          reject(new Error("Chrome DevTools WebSocket could not connect"));
        }, { once: true });
      });
      return new DevTools(socket);
    } catch (error) {
      socket.close();
      throw error;
    }
  }

  send<T>(method: string, params = {}, sessionId?: string, timeoutMs = 10_000): Promise<T> {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error("Chrome DevTools disconnected"));
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error(`Chrome DevTools timed out on ${method}`)), timeoutMs);
      const finish = (error?: Error, result?: unknown) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (error) reject(new Error(`${method}: ${error.message}`));
        else resolve(result as T);
      };
      this.pending.set(id, finish);
      try {
        this.socket.send(JSON.stringify({ id, method, params, sessionId }));
      } catch {
        finish(new Error("Chrome DevTools could not send the command"));
      }
    });
  }

  close() {
    this.socket.close();
  }
}

// These functions are serialized into the inspected page. Their state lives in that document.
function showCaption(id: string, caption: string | null) {
  document.getElementById(id)?.remove();
  if (caption === null) return;
  const bar = document.createElement("div");
  bar.id = id;
  bar.textContent = caption;
  Object.assign(bar.style, {
    position: "fixed", inset: "auto 0 0", zIndex: "2147483647", boxSizing: "border-box",
    padding: "16px 36px", borderTop: "3px solid #ff8c00",
    // Keep the caption's contrast independent of the recorded page's theme.
    background: "#080e22", color: "#f3f5ff",
    font: '600 26px/1.35 "Open Sans", system-ui, sans-serif', textAlign: "center",
    pointerEvents: "none",
  });
  document.body.append(bar);
  return document.fonts.ready.then(() => new Promise<void>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
}

function useTarget(target: Target, operation: "find" | "scroll" | "click" | "focus", destination?: string) {
  function find(root: ParentNode, { selector, text }: { selector: string; text?: string }): Element | undefined {
    const candidates = root instanceof Element && root.matches(selector) ? [root] : root.querySelectorAll(selector);
    return Array.from(candidates).find(node => node.getClientRects().length > 0
      && (text === undefined || node.textContent?.replace(/\s+/g, " ").includes(text)));
  }
  const root = target.within === "fragment" ? document.getElementById(decodeURIComponent(location.hash.slice(1)))
    : target.within ? find(document, target.within) : document;
  if (!root) return false;
  const element = find(root, target) ?? (target.fallback && find(root, target.fallback));
  if (!element) return false;
  if (operation === "find") return true;
  if (operation === "scroll") {
    window.scrollBy({ top: element.getBoundingClientRect().top - 35, behavior: "instant" });
    return true;
  }
  if (!(element instanceof HTMLElement)) throw new Error("Tour target cannot be clicked or focused");
  if (destination) {
    if (!(element instanceof HTMLAnchorElement) || element.origin + element.pathname !== destination) {
      throw new Error("Tour link does not lead to the expected page");
    }
    const href = element.href;
    element.click();
    return href;
  }
  if (operation === "focus") element.focus();
  else element.click();
  return true;
}

function pageReady(href: string) {
  if (location.href !== href || document.readyState !== "complete") return false;
  const heading = document.querySelector("main h1#content");
  if (heading?.textContent === "Page not found") throw new Error("Site page was not found");
  return !!heading;
}

function searchReady(query: string) {
  return new URLSearchParams(location.search).get("q") === query;
}

async function waitFor<T>(description: string, read: () => T | Promise<T>, signal: AbortSignal, timeoutMs = 15_000) {
  const deadline = performance.now() + timeoutMs;
  do {
    signal.throwIfAborted();
    const result = await read();
    if (result) return result;
    await Bun.sleep(100);
  } while (performance.now() < deadline);
  throw new Error(`Timed out waiting for ${description}`);
}

const captionId = "stonks-demo-video-caption";
const blank = "about:blank";

export function startChrome(executable: string, profile: string, signal: AbortSignal): DemoChrome {
  signal.throwIfAborted();
  const child = Bun.spawn([
    executable, "--headless=new", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0",
    `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--disable-sync", "--use-mock-keychain", "--password-store=basic",
    "--disable-gpu", "--mute-audio", `--window-size=${width},${height}`, blank,
  ], {
    detached: true, stdio: ["ignore", "ignore", "ignore"],
    env: { HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR },
  });
  let cdp: DevTools | undefined;
  let session: string;

  async function connect() {
    const endpoint = await waitFor("Chrome to start", () => {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error("Chrome exited before DevTools was ready");
      try {
        const [port, path] = readFileSync(join(profile, "DevToolsActivePort"), "utf8").trim().split(/\r?\n/);
        if (port && /^\d+$/.test(port) && path && /^\/devtools\/browser\/[\w-]+$/.test(path)) {
          return `ws://127.0.0.1:${port}${path}`;
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }, signal);
    cdp = await DevTools.connect(endpoint);
    const { targetInfos } = await cdp.send<{ targetInfos: { type: string; url: string; targetId: string }[] }>(
      "Target.getTargets");
    const initial = targetInfos.find(target => target.type === "page" && target.url === blank);
    const { targetId } = initial ?? await cdp.send<{ targetId: string }>("Target.createTarget", { url: blank });
    ({ sessionId: session } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true }));
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: deviceScale, mobile: false });
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  }

  function send<T>(method: string, params?: object) {
    if (!cdp) throw new Error("Chrome DevTools is not ready");
    return cdp.send<T>(method, params, session);
  }

  async function evaluate<T>(expression: string) {
    const reply = await send<{ result: { value?: T }; exceptionDetails?: { exception?: { description?: string }; text: string } }>(
      "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (reply.exceptionDetails) {
      throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    }
    return reply.result.value as T;
  }

  function invoke<T>(fn: (...args: never[]) => unknown, ...args: unknown[]) {
    return evaluate<T>(`(${fn.toString()})(${args.map(arg => JSON.stringify(arg) ?? "undefined").join(", ")})`);
  }

  function duringNavigation<T>(work: Promise<T>) {
    return work.catch((error: Error) => {
      if (/context.*(?:destroyed|not found)|Cannot find context|Inspected target navigated/i.test(error.message)) return undefined;
      throw error;
    });
  }

  function waitForPage(href: string) {
    return waitFor(new URL(href).pathname, () => duringNavigation(invoke<boolean>(pageReady, href)), signal, 30_000);
  }

  function target(selector: Target, operation: Parameters<typeof useTarget>[1], destination?: string) {
    return waitFor(selector.selector, () => invoke<boolean | string>(
      useTarget, selector, operation, destination), signal);
  }

  async function screenshot() {
    const { data } = await send<{ data: string }>("Page.captureScreenshot", {
      format: "jpeg", quality: 85, fromSurface: true, captureBeyondViewport: false,
    });
    return Buffer.from(data, "base64");
  }

  async function exitedWithin(ms: number) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        child.exited.then(() => true),
        new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), ms); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  function signalChrome(signalName: NodeJS.Signals) {
    try {
      process.kill(-child.pid, signalName);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      if (child.exitCode === null && child.signalCode === null) child.kill(signalName);
    }
  }

  return {
    async navigate(url) {
      if (!cdp) await connect();
      const { errorText } = await send<{ errorText?: string }>("Page.navigate", { url: url.href });
      if (errorText) throw new Error(`Cannot load ${url.pathname}: ${errorText}`);
      await waitForPage(url.href);
    },
    async act(action: Action, origin: string) {
      signal.throwIfAborted();
      switch (action.kind) {
        case "load":
          return;
        case "scroll":
          if ("pixels" in action) {
            await evaluate(`window.scrollBy({top: ${action.pixels}, behavior: "instant"})`);
          } else {
            await target(action.target, "scroll");
          }
          return;
        case "click": {
          const href = await target(action.target, "click", action.to && new URL(action.to, origin).href);
          if (typeof href === "string") await waitForPage(href);
          if (action.show) await target(action.show, "scroll");
          return;
        }
        case "search":
          await target(action.target, "focus");
          await send("Input.insertText", { text: action.query });
          await waitFor("visibility search URL", () => invoke<boolean>(searchReady, action.query), signal);
          await target(action.result, "find");
          await target(action.target, "scroll");
          return;
        case "wait-for-proof":
          await waitFor("the verification result", () => invoke<boolean>(useTarget, action.result, "find"), signal, 45_000);
          await target(action.show, "scroll");
      }
    },
    async caption(text) {
      await invoke(showCaption, captionId, text);
    },
    async capture(frameCount, write) {
      if (!cdp) throw new Error("Chrome DevTools is not ready");
      let frame = await screenshot();
      let updated = performance.now();
      cdp.onFrame = data => {
        frame = Buffer.from(data, "base64");
        updated = performance.now();
      };
      await send("Page.startScreencast", {
        format: "jpeg", quality: 85, maxWidth: width * deviceScale, maxHeight: height * deviceScale, everyNthFrame: 1,
      });
      const start = performance.now();
      try {
        for (let index = 0; index < frameCount; index++) {
          signal.throwIfAborted();
          const delay = start + index * (1_000 / fps) - performance.now();
          if (delay > 0) await Bun.sleep(delay);
          // A static or throttled page may produce no screencast events. Refresh stale frames on a timer.
          if (performance.now() - updated > 1_000) {
            const previous = updated;
            const fresh = await screenshot();
            if (updated === previous) {
              frame = fresh;
              updated = performance.now();
            }
          }
          write(frame);
        }
      } finally {
        cdp.onFrame = undefined;
        await send("Page.stopScreencast");
      }
    },
    async stop() {
      try {
        if (cdp) {
          await cdp.send("Browser.close", {}, undefined, 2_000).catch(() => {});
          if (await exitedWithin(5_000)) return;
        }
        signalChrome("SIGTERM");
        if (await exitedWithin(5_000)) return;
        signalChrome("SIGKILL");
        if (!await exitedWithin(5_000)) throw new Error("Chrome did not exit after SIGKILL");
      } finally {
        cdp?.close();
      }
    },
  };
}
