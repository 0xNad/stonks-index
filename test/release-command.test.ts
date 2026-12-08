import { expect, spyOn, test } from "bun:test";
import { releasePorts } from "../scripts/release";

test("release captures JSON and logs only the last stderr on timeout", async () => {
  const log = spyOn(console, "error").mockImplementation(() => {});
  const options = { cwd: process.cwd(), env: {}, capture: true };
  try {
    const output = await releasePorts.run({ ...options,
      args: [process.execPath, "-e", 'console.error("successful diagnostics"); console.log(JSON.stringify({ ok: true }))'] });
    expect(JSON.parse(output)).toEqual({ ok: true });
    expect(log).not.toHaveBeenCalled();

    await expect(releasePorts.run({ ...options, timeoutMs: 750, args: [process.execPath, "-e", `
      console.error("old diagnostics", "x".repeat(8192), "last upload progress");
      setInterval(() => {}, 1000);
    `] })).rejects.toThrow("Command timed out after 0.75 seconds");
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]?.[0]).toContain("last upload progress");
    expect(log.mock.calls[0]?.[0]).not.toContain("old diagnostics");
  } finally { log.mockRestore(); }
});
