export function answerModelLabel(pinnedModel: string, reportedModel: string | null): string {
  if (reportedModel === null) return `${pinnedModel} (requested, not reported)`;
  return reportedModel === pinnedModel ? reportedModel : `${reportedModel} (pinned: ${pinnedModel})`;
}

/** Render model text as plain text without changing the saved evidence. */
export function answerDisplay(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)+\|?[ \t]*$/gm, "")
    .replace(/^[ \t]*#{1,6}(?:[ \t]+|$)(.*?)(?:[ \t]+#+[ \t]*)?$/gm, "$1")
    .replace(/^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+/gm, "")
    .replace(/\[([^\]\n]+)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "$1")
    .replace(/\[([^\]\n]+)\]\[[^\]\n]*\]/g, "$1")
    .replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/g, "$1")
    .replace(/(?<!\*)(\*{1,3})(?=[^\s*])([^\n]*?[^\s*])\1(?!\*)/g, "$2")
    .replace(/(?<![\w_])(_{1,3})(?=[^\s_])([^\n]*?[^\s_])\1(?![\w_])/g, "$2")
    // A first sentence or quote can start or end inside a bold run; its other half is outside the excerpt.
    .replace(/\*{2,}/g, "")
    .replace(/(?<![\p{L}\p{N}])_{2,}|_{2,}(?![\p{L}\p{N}])/gu, "")
    .replace(/\x60+/g, "")
    .replace(/^[ \t]*\|[ \t]*|[ \t]*\|[ \t]*$/gm, "")
    .replace(/[ \t]*\|[ \t]*/g, " · ")
    .replace(/\s+/g, " ")
    .trim();
}
