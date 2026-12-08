import { count, record } from "./events";
import type { CliAdapter } from "./events";

export const gemini: CliAdapter = {
  args: (pin, question) => [
    "--model", pin, "--output-format", "stream-json", "--approval-mode", "default",
    "--extensions", "",
    "--prompt", question,
  ],
  instructionFiles: { home: [".gemini/GEMINI.md"], parents: ["GEMINI.md"] },
  observe(event) {
    if (event.type === "init") return [{ kind: "model", value: event.model }];
    if (event.type === "message" && event.role === "assistant" && typeof event.content === "string") {
      return [{ kind: "answer", text: event.content, append: event.delta === true }];
    }
    if (event.type === "tool_use") {
      if (event.tool_name === "google_web_search") return [{ kind: "search" }];
      if (event.tool_name !== "web_fetch") return [{ kind: "forbidden", name: event.tool_name }];
      return [{ kind: "dispatched" }];
    }
    if (event.type === "error" || (event.type === "result" && event.status === "error")) {
      const error = record(event.error);
      return [{ kind: "error", value: error.message ?? event.message, category: error.type ?? error.code }];
    }
    if (event.type !== "result") return [];
    const stats = record(event.stats);
    return [{ kind: "model", value: event.model }, { kind: "finish", value: event.finish_reason },
      { kind: "usage", usage: { inputTokens: count(stats.input_tokens), outputTokens: count(stats.output_tokens),
        searches: count(stats.searches) } }];
  },
};
