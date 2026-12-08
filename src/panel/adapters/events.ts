import type { Answer, PanelMember, Usage } from "../../core/types";
import { UNKNOWN_USAGE } from "..";
import type { CallMetadata, CallResult } from "..";

export type Event = Record<string, unknown>;
export type Observation =
  | { kind: "model"; value: unknown }
  | { kind: "answer"; text: string; append?: boolean }
  | { kind: "content"; text: string }
  | { kind: "dispatched" }
  | { kind: "search" }
  | { kind: "forbidden"; name?: unknown; variant?: unknown }
  | { kind: "links"; urls: unknown }
  | { kind: "usage"; usage: Partial<Usage> }
  | { kind: "finish"; value: unknown }
  | { kind: "invalid-result" }
  | { kind: "error"; value: unknown; category?: unknown };

export interface CliOutput {
  stdout: string;
  stderr: string;
  exitCode: number;
  interrupted?: boolean;
}

export interface OutputObserver {
  content(value: string): void;
  forbidden(): void;
}

export interface CliAdapter {
  args(pin: string, question: string, control: boolean): string[];
  instructionFiles: { home: string[]; parents: string[] };
  reportsModel?: boolean;
  requiresResult?: boolean;
  observe(event: Event): Observation[];
  bannerModels?(stderr: string): string[];
}

export function record(value: unknown): Event {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Event : {};
}

export const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : null;

function url(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  try {
    if (/^https?:\/\//i.test(value)) {
      const parsed = new URL(value);
      if (parsed.hostname && !parsed.username && !parsed.password) return value;
    }
  } catch { /* malformed link stays out of citation metadata */ }
}

type Fault =
  | { kind: "unavailable"; code: "plan-limit" | "signed-out" }
  | { kind: "retryable"; code: "transient" }
  | { kind: "error"; code: "tool-failed" };

function issue(value: unknown, category?: unknown): Fault {
  const hint = typeof value === "string" ? value : "";
  if (["plan_limit", "usage_limit_reached", "rate_limit_exceeded", "quota_exhausted", "RESOURCE_EXHAUSTED"].includes(String(category))
    || /\b(?:weekly (?:usage )?limit|usage limit|plan limit|rate limit|quota (?:exceeded|exhausted)|hit your limit)\b/i.test(hint)) {
    return { kind: "unavailable", code: "plan-limit" };
  }
  if (["unauthenticated", "authentication_required", "authentication_failed", "no_credential", "UNAUTHENTICATED"].includes(String(category))
    || /\b(?:not logged in|not signed in|sign.in required|login required|please (?:log|sign) in|unauthenticated)\b/i.test(hint)) {
    return { kind: "unavailable", code: "signed-out" };
  }
  if (["overloaded", "server_error", "UNAVAILABLE"].includes(String(category))
    || /\b(?:temporarily unavailable|overloaded|service unavailable)\b/i.test(hint)) {
    return { kind: "retryable", code: "transient" };
  }
  return { kind: "error", code: "tool-failed" };
}

const modelId = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/;
const faultPriority = (fault: Fault) => fault.kind === "unavailable" ? 2 : fault.kind === "retryable" ? 1 : 0;
const toolLabel = (value: unknown) => typeof value === "string" && /^[a-z0-9_]/i.test(value)
  && !/[^a-z0-9_.: -]/i.test(value) ? value : undefined;

export function parseOutput(adapter: CliAdapter, member: PanelMember, output: CliOutput, watch?: OutputObserver): CallResult {
  let text = "";
  let invalid = false;
  let invalidResult = false;
  let sawResult = false;
  let forbidden = false;
  const forbiddenTools = new Set<string>();
  let searched = 0;
  let finishReason: string | null = null;
  const faults: Fault[] = [];
  let dispatched = false;
  const models = new Set(adapter.bannerModels?.(output.stderr));
  let unreadableModel = false;
  const links = new Set<string>();
  const observedCitations = new Set<string>();
  const usage: Usage = { ...UNKNOWN_USAGE };
  watch?.content(output.stderr);
  const watchStrings = watch && ((key: string, value: unknown) => {
    watch.content(key);
    if (typeof value === "string") watch.content(value);
    return value;
  });

  for (const line of output.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let event: Event;
    try { event = record(JSON.parse(line, watchStrings)); }
    catch { invalid = true; watch?.content(line); continue; }
    sawResult ||= event.type === "result";

    for (const observation of adapter.observe(event)) {
      switch (observation.kind) {
        case "model":
          if (typeof observation.value === "string") models.add(observation.value);
          else if (observation.value != null) unreadableModel = true;
          break;
        case "dispatched":
          dispatched = true;
          break;
        case "answer":
          dispatched ||= !!observation.text.trim();
          text = observation.append ? text + observation.text : observation.text;
          break;
        case "content":
          watch?.content(observation.text);
          break;
        case "forbidden": {
          forbidden = true;
          watch?.forbidden();
          if (forbiddenTools.size >= 5) break;
          const name = toolLabel(observation.name);
          const variant = toolLabel(observation.variant)?.slice(0, 37);
          if (variant) {
            const suffix = ` (${variant})`;
            forbiddenTools.add((name ?? "unknown").slice(0, 80 - suffix.length) + suffix);
          } else if (name) forbiddenTools.add(name.slice(0, 80));
          break;
        }
        case "search":
          dispatched = true;
          searched++;
          break;
        case "links":
          if (Array.isArray(observation.urls)) {
            for (const value of observation.urls) {
              if (typeof value === "string") observedCitations.add(value);
              const citation = url(value);
              if (citation) links.add(citation);
            }
          }
          break;
        case "usage":
          for (const field of ["inputTokens", "outputTokens", "searches"] as const) {
            usage[field] = observation.usage[field] ?? usage[field];
          }
          break;
        case "finish":
          if (typeof observation.value === "string" && /^(?:stop|end_turn|length|max_tokens|tool_use|success|refusal|STOP|MAX_TOKENS)$/.test(observation.value)) {
            finishReason = observation.value;
          }
          break;
        case "invalid-result":
          invalidResult = true;
          break;
        case "error":
          if (typeof observation.value === "string") watch?.content(observation.value);
          if (typeof observation.category === "string") watch?.content(observation.category);
          faults.push(issue(observation.value, observation.category));
          break;
      }
    }
  }
  watch?.content(text);

  const readableModels = [...models].filter(model => modelId.test(model.trim()));
  const mismatch = readableModels.find(model => model !== member.model);
  unreadableModel ||= readableModels.length !== models.size;
  const reportedModel = mismatch ?? (models.has(member.model) ? member.model : null);
  if (searched > 0) usage.searches = Math.max(searched, usage.searches ?? 0);
  const searchUsed = usage.searches === null ? null : usage.searches > 0;
  dispatched ||= Object.values(usage).some(value => value !== null && value > 0);
  const metadata: CallMetadata = { reportedModel, usage, searchUsed };
  const evidence = { dispatched, metadata };
  if (forbidden) return { kind: "error", code: "forbidden-tool", ...evidence,
    ...(forbiddenTools.size ? { forbiddenTools: [...forbiddenTools] } : {}) };
  if (invalidResult) return { kind: "error", code: "invalid-output", ...evidence };
  if (mismatch || unreadableModel) return { kind: "error", code: "model-mismatch", ...evidence };

  // Prefer an actionable terminal cause over generic summaries or transient failures in either stream.
  if (output.exitCode !== 0 || output.interrupted) faults.push(issue(output.stderr));
  const fault = faults.sort((left, right) => faultPriority(right) - faultPriority(left))[0];
  if (fault?.kind === "unavailable") return { ...fault, ...evidence };
  if (output.interrupted) return { kind: "uncertain", code: "timeout", ...evidence };
  if (adapter.requiresResult && !sawResult && fault?.kind !== "retryable") {
    return { kind: "error", code: "invalid-output", ...evidence };
  }
  if (fault) return { ...fault, ...evidence };
  if (invalid || !text.trim()) return { kind: "error", code: "invalid-output", ...evidence };

  for (const match of text.matchAll(/https?:\/\/[^\s<>"\x60)\]]+/gi)) {
    const citation = url(match[0].replace(/[.,;!?]+$/, ""));
    if (citation) links.add(citation);
  }
  const flags: Answer["flags"] = [];
  if (reportedModel === null && adapter.reportsModel === false) flags.push("model-not-reported");
  if (searchUsed === null) flags.push("search-unknown");
  if (searchUsed === false) flags.push("no-search");
  if (!links.size) flags.push("no-links");
  if (finishReason && /length|max_tokens/i.test(finishReason)) flags.push("cut-off");
  if (finishReason === "refusal") flags.push("refused");
  return { kind: "answer", ...evidence, observedCitations: [...observedCitations], answer: {
    text, model: member.model, reportedModel, provider: member.route, finishReason, citations: [...links], searchUsed, usage, flags,
  } };
}
