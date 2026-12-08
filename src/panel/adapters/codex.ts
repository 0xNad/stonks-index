import { count, record } from "./events";
import type { CliAdapter } from "./events";

export const codex: CliAdapter = {
  reportsModel: false,
  args: (pin, question) => [
    "--search", "--ask-for-approval", "never",
    "-c", "features.shell_tool=false", "-c", "features.unified_exec=false", "-c", "features.view_image=false",
    "-c", "features.image_generation=false", "-c", "features.apps=false", "-c", "features.plugins=false", "-c", "features.hooks=false",
    "-c", "features.skills=false", "-c", "features.memories=false",
    "exec", "--skip-git-repo-check", "--ephemeral", "--json", "--sandbox", "read-only", "--model", pin, "--", question,
  ],
  instructionFiles: { home: [".codex/AGENTS.md", ".codex/AGENTS.override.md"], parents: ["AGENTS.md", "AGENTS.override.md"] },
  bannerModels(stderr) {
    const lines = stderr.split(/\r?\n/);
    const start = lines.findIndex(line => /^OpenAI Codex\b/.test(line));
    if (start === -1) return [];
    return lines.slice(start + 1).flatMap(line => {
      const field = /^[ \t]*model[ \t]*:(.*)$/i.exec(line);
      return field ? [field[1]!.trim()] : [];
    });
  },
  observe(event) {
    switch (event.type) {
      case "thread.started":
      case "session.started": return [{ kind: "model", value: event.model }];
      case "item.started":
      case "item.completed": {
        const item = record(event.item);
        if (["command_execution", "file_change", "mcp_tool_call", "collab_tool_call"].includes(String(item.type))) {
          return [{ kind: "forbidden", name: item.tool ?? item.type }];
        }
        if (item.type === "web_search" && event.type === "item.completed") return [{ kind: "search" }];
        if (item.type === "agent_message" && typeof item.text === "string") return [{ kind: "answer", text: item.text }];
        return [];
      }
      case "turn.completed": {
        const usage = record(event.usage);
        return [{ kind: "dispatched" }, { kind: "model", value: event.model }, { kind: "usage", usage: {
          inputTokens: count(usage.input_tokens), outputTokens: count(usage.output_tokens), searches: count(usage.web_search_requests),
        } }, { kind: "finish", value: event.finish_reason }];
      }
      case "error":
      case "turn.failed": {
        const error = record(event.error);
        return [{ kind: "error", value: error.message ?? event.message, category: error.code ?? event.code }];
      }
      default: return [];
    }
  },
};
