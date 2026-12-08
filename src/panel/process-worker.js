import { spawn } from "node:child_process";

// This process retains the inherited writer lock. Only the tool gets its disposable environment.
const [env, executable, ...args] = process.argv.slice(1);
const child = spawn(executable, args, {
  env: JSON.parse(env), detached: true, stdio: ["ignore", "inherit", "inherit"],
});

function stopGroup() {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

// EOF means the collector cancelled the invocation or exited, including under SIGKILL.
process.stdin.once("end", stopGroup);
process.stdin.resume();
child.once("error", () => process.exit(125));
child.once("exit", code => {
  stopGroup();
  process.exit(code ?? 1);
});
