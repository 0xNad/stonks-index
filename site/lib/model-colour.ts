import type { CSSProperties } from "react";

type ModelToken = "model-claude" | "model-gpt" | "model-grok" | "model-unknown";

export function modelColour(member: string, resolve: (token: ModelToken) => string = token => `var(--${token})`) {
  switch (member.trim().toLowerCase()) {
    case "claude": return resolve("model-claude");
    case "gpt": return resolve("model-gpt");
    case "grok": return resolve("model-grok");
    default: return resolve("model-unknown");
  }
}

export function modelStyle(member: string): CSSProperties {
  return { "--model-colour": modelColour(member) } as CSSProperties;
}
