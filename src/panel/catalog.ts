import type { PanelMember } from "../core/types";

export type ToolId = "claude" | "gpt" | "grok" | "gemini";

export const PINS = {
  claude: { id: "claude", label: "Claude", model: "claude-opus-5-5", route: "Claude Code" },
  gpt: { id: "gpt", label: "GPT", model: "gpt-6.2-sol", route: "Codex" },
  grok: { id: "grok", label: "Grok 4.7 Build, via the Grok command-line tool", model: "grok-4.7-build", request: "grok-4.7", route: "Grok CLI" },
  gemini: { id: "gemini", label: "Gemini", model: "gemini-4-hydrogen", route: "Gemini CLI" },
} as const satisfies Record<ToolId, PanelMember>;

export const CLAUDE_READER_MEMBER = {
  id: "reader-1", label: "reader-1", model: "claude-haiku-5-5", route: PINS.claude.route,
} as const satisfies PanelMember;

export function isToolId(id: string): id is ToolId {
  return Object.hasOwn(PINS, id);
}

/** The model id passed to a tool's own switch: the pin, unless the tool serves the pin under another request id. */
export function requestModel(id: ToolId): string {
  const member: PanelMember = PINS[id];
  return member.request ?? member.model;
}
