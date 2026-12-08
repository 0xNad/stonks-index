import { READER_1_SCHEMA } from "../../core/reader-schema";
import { count, record } from "./events";
import type { CliAdapter, Observation } from "./events";

function args(pin: string, question: string, control: boolean, reader = false): string[] {
  return [
    "--print", "--model", pin, "--output-format", "stream-json", "--verbose", "--no-session-persistence",
    ...(reader ? ["--safe-mode", "--no-chrome", "--disable-slash-commands", "--tools", "",
      "--disallowedTools", "WebSearch,WebFetch", "--json-schema", JSON.stringify(READER_1_SCHEMA),
      "--system-prompt", "Classify recorded answers as instructed."]
      : ["--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch,WebFetch"]),
    "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
    ...(control ? [] : ["--setting-sources", ""]),
    "--", question,
  ];
}

export const claude: CliAdapter = {
  args,
  instructionFiles: { home: [".claude/CLAUDE.md"], parents: ["CLAUDE.md", "CLAUDE.local.md", ".claude/CLAUDE.md"] },
  observe(event) {
    if (event.type === "system" && event.subtype === "init") return [{ kind: "model", value: event.model }];
    if (event.type === "assistant") {
      const message = record(event.message);
      if (message.model === "<synthetic>") {
        // Claude Code emits local diagnostics as assistant frames without model dispatch.
        return [event.api_error ?? message.api_error, event.error ?? message.error]
          .filter(category => typeof category === "string")
          .map(category => ({ kind: "error", value: null, category }));
      }
      const observations: Observation[] = [{ kind: "dispatched" }, { kind: "model", value: message.model }];
      for (const value of Array.isArray(message.content) ? message.content : []) {
        const part = record(value);
        if (part.type === "server_tool_use" || part.type === "tool_use") {
          if (part.name === "web_search" || part.name === "WebSearch") observations.push({ kind: "search" });
          else if (part.name !== "web_fetch" && part.name !== "WebFetch") observations.push({ kind: "forbidden", name: part.name });
        }
        if (part.type === "text" && typeof part.text === "string") observations.push({ kind: "content", text: part.text });
        if (Array.isArray(part.citations)) observations.push({ kind: "links", urls: part.citations.map(value => record(value).url) });
      }
      return observations;
    }
    if (event.type !== "result") return [];
    const usage = record(event.usage);
    if (event.is_error === true) {
      return [{ kind: "error", value: [event.result, ...(Array.isArray(event.errors) ? event.errors : [])].join("\n"), category: event.subtype }];
    }
    return [
      { kind: "model", value: event.model },
      ...(typeof event.result === "string" ? [{ kind: "answer", text: event.result } as const] : []),
      { kind: "finish", value: event.stop_reason ?? event.subtype },
      { kind: "usage", usage: { inputTokens: count(usage.input_tokens), outputTokens: count(usage.output_tokens),
        searches: count(record(usage.server_tool_use).web_search_requests) } },
    ];
  },
};

export const claudeReader: CliAdapter = {
  ...claude,
  args: (pin, question) => args(pin, question, false, true),
  requiresResult: true,
  observe(event) {
    if (event.type === "result" && Object.hasOwn(event, "structured_output") && event.is_error !== true) {
      event = { ...event, result: JSON.stringify(event.structured_output) };
    }
    const message = record(event.message);
    const content = event.type === "assistant" && Array.isArray(message.content) ? message.content : [];
    const allowed = (value: unknown) => {
      const { name, type } = record(value);
      return type === "tool_use" && name === "StructuredOutput";
    };
    const observations = claude.observe(content.some(allowed)
      ? { ...event, message: { ...message, content: content.filter(value => !allowed(value)) } } : event);
    const tools = record(record(event.usage).server_tool_use);
    if (event.type === "system" && event.subtype === "init"
      && !(Array.isArray(event.tools) && (event.tools.length === 0 || (event.tools.length === 1 && event.tools[0] === "StructuredOutput")))) {
      const names = Array.isArray(event.tools) ? event.tools.filter(name => name !== "StructuredOutput") : [];
      for (const name of names.length ? names : [undefined]) observations.push({ kind: "forbidden", name });
    }
    for (const value of content) {
      const { name, type } = record(value);
      if (!allowed(value) && /(?:^|_)tool_use$/.test(String(type))) observations.push({ kind: "forbidden", name });
    }
    if (Object.values(tools).some(value => Number(value) > 0)) observations.push({ kind: "forbidden" });
    return observations;
  },
};
