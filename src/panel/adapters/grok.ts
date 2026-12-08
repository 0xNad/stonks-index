import { count, record } from "./events";
import type { CliAdapter, Observation } from "./events";

const allowedTools = new Set(["web_search", "web_fetch"]);

// Grok also reports its native search as a tool_use named "Web search:" with variant WebSearch (mini, 2 Dec).
function allowedTool(part: Record<string, unknown>): boolean {
  if (typeof part.name !== "string") return false;
  if (allowedTools.has(part.name)) return true;
  const input = record(part.input);
  return part.name === "Web search:" && input.variant === "WebSearch";
}

export const grok: CliAdapter = {
  requiresResult: true,
  args: (pin, question) => [
    "--model", pin, "--output-format", "streaming-messages-json", "--no-memory", "--no-plan", "--no-subagents",
    "--tools", "web_search,web_fetch", "--allowed-tools", "web_search,web_fetch",
    // Grok still offers a tool-discovery helper outside --tools; the live file-read check caught it (mini, 2 Dec).
    "--disallowed-tools", "search_tool",
    "-p", question,
  ],
  // Only files Grok loads: live controls showed it never reads GROK.md or AGENTS.md in the work folder or its parents (mini, 2 Dec).
  instructionFiles: { home: [".grok/AGENTS.md"], parents: [] },
  observe(event) {
    if (event.type === "assistant") {
      const message = record(event.message);
      const observations: Observation[] = [{ kind: "dispatched" }];
      for (const value of Array.isArray(message.content) ? message.content : []) {
        const part = record(value);
        if ((part.type === "server_tool_use" || part.type === "tool_use") && !allowedTool(part)) {
          observations.push({ kind: "forbidden", name: part.name, variant: record(part.input).variant });
        }
      }
      return observations;
    }
    if (event.type === "error") return [{ kind: "error", value: event.message, category: event.code }];
    if (event.type !== "result") return [];
    const models = Object.entries(record(event.modelUsage));
    // modelUsage.webSearchRequests reads 0 even after searches; usage.server_tool_use carries the real count.
    const perModel = models.reduce((total, [, usage]) => total + (count(record(usage).webSearchRequests) ?? 0), 0);
    const searches = Math.max(perModel, count(record(record(event.usage).server_tool_use).web_search_requests) ?? 0);
    if (event.is_error === true || models.length !== 1 || typeof event.result !== "string") {
      return [{ kind: "usage", usage: { searches } }, { kind: "invalid-result" }];
    }
    // Init and assistant frames repeat the request id. Only modelUsage identifies the served build.
    const [model, value] = models[0]!;
    const usage = record(value);
    return [
      { kind: "model", value: model },
      { kind: "answer", text: event.result },
      { kind: "finish", value: event.stop_reason ?? event.subtype },
      { kind: "usage", usage: { inputTokens: count(usage.inputTokens), outputTokens: count(usage.outputTokens), searches } },
    ];
  },
};
