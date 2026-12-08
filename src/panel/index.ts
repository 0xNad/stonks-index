import type { Answer, PanelMember, Usage } from "../core/types";

export type RoundCanaryGap = "canary-failed" | "canary-control-missing";
export type MemberGapReason = "plan-limit" | "signed-out" | "tool-unverified" | "plan-ceiling"
  | "tool-changed-preflight-failed" | RoundCanaryGap;
export const callCodes = ["model-mismatch", "invalid-output", "tool-failed", "transient", "timeout", "forbidden-tool",
  "launch-failed", "answer-outside-window", "interrupted-dispatch", "plan-limit", "signed-out", "tool-unverified",
  "plan-ceiling", "tool-changed-preflight-failed", "canary-failed", "canary-control-missing"] as const;
export type CallCode = typeof callCodes[number];

export interface CallMetadata {
  reportedModel: string | null;
  usage: Usage;
  searchUsed: boolean | null;
}

export type CallResult = (
  | { kind: "answer"; answer: Answer; observedCitations?: readonly string[] }
  | { kind: "retryable" | "error" | "uncertain"; code: CallCode; forbiddenTools?: readonly string[] }
  | { kind: "unavailable"; code: MemberGapReason }
) & { dispatched: boolean; metadata?: CallMetadata };

export interface ModelProvider {
  beforeRound?(member: PanelMember, signal: AbortSignal): Promise<MemberGapReason | null>;
  ask(member: PanelMember, question: string, signal: AbortSignal): Promise<CallResult>;
}

export interface PilotReplay {
  serialize(): Promise<{ passed: number; failed: number; answers: unknown; market: unknown }>;
}

export const UNKNOWN_USAGE: Readonly<Usage> = { inputTokens: null, outputTokens: null, searches: null };
