import { RunError } from "../core/errors";
import type { Answer } from "../core/types";

export type PrivacyReason = "local-path" | "email" | "machine-identity" | "private-marker" | "scan-failed";
export type Guard = (fields: readonly string[]) => PrivacyReason | null;

const knownLocalPath = /(?:(?<![\w/.])\/+(?:home|Users|root|tmp|private|var|etc|opt|usr|nix|Applications|Library|System|bin|sbin|lib(?:64)?|run|srv|mnt|media|Volumes|proc|sys|dev)\/|(?:^|[^\w])~[\\/])/i;
const posixPath = /(?<![\p{L}\p{M}\p{N}\p{Pc}/~])~?\/+(?!\s)[^/\r\n\u2028\u2029]{1,255}(?<!\s)\//u;
const otherLocalPath = /\bfile:(?=\S)|\b[a-z]:[\\/]|\\\\[^\s\\/]+\\[^\s\\/]/i;
const urlStart = new RegExp([
  /(?<![\p{L}\p{M}\p{N}_.\/~])(?:[a-z][a-z\d+.-]*:)?\/\//u,
  /(?:[^@\s/:<>"'`|]+(?::[^@\s/<>"'`|]*)?@)?/,
  /(?:\[[\da-f:.]+\]|[\p{L}\p{M}\p{N}_-]+(?:\.[\p{L}\p{M}\p{N}_-]+)*\.?)(?::\d+)?/u,
  /(?=[/?#]|$|[\s<>"'`()\[\]{}|])/,
].map(part => part.source).join(""), "giu");
// A literal pipe can start the next Markdown table cell.
const urlBoundary = /[\s<>"'`\\|]/u;
const forwardShareRoot = /^\/\/[\p{L}\p{N}_-]+\/[^/\s?#]+\/$/u;
const pathMarkup = new RegExp([
  `(${otherLocalPath.source})`,
  /^[ \t]*(?:>[ \t]*)*~{3,}(?![~/])/.source,
  /(?<![\p{L}\p{M}\p{N}\p{Pc}])_{1,3}(?!_)(?=\S)/u.source,
  /[`"'‘’“”()[\]{}<>]/.source,
].join("|"), "gimu");
const email = /[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/iu;
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const normalize = (field: string) => field.normalize("NFKC").replace(/[\u200B-\u200F\uFEFF]/g, "");
const decodeEscapes = (field: string) => field.replace(/(?:%[0-9a-f]{2})+/gi, sequence => {
  try { return decodeURIComponent(sequence); } catch { return sequence; }
});

function urlEnd(field: string, start: number): number {
  if (!/[/?#]/.test(field.charAt(start))) return start;
  let depth = 0;
  let opening = start;
  let end = start;
  for (; end < field.length; end++) {
    const character = field.charAt(end);
    if (urlBoundary.test(character) || (depth === 0 && /[\[\]{}]/.test(character))) break;
    if (character === "(") {
      if (depth === 0) opening = end;
      depth++;
    } else if (character === ")") {
      // The surrounding Markdown link can close here.
      if (depth === 0) break;
      depth--;
    }
  }
  return depth === 0 ? end : opening;
}

function withoutUrls(field: string): string {
  let plain = "";
  let offset = 0;
  urlStart.lastIndex = 0;
  for (let match = urlStart.exec(field); match; match = urlStart.exec(field)) {
    const end = urlEnd(field, urlStart.lastIndex);
    const token = field.slice(match.index, end);
    // Keep file URIs, drive roots, known local roots, and bare-host share roots.
    const local = /^(?:file|[a-z]):/i.test(token) || (token.startsWith("//") && knownLocalPath.test(token))
      || forwardShareRoot.test(token);
    plain += field.slice(offset, match.index) + (local ? token : " ");
    offset = urlStart.lastIndex = end;
  }
  return plain + field.slice(offset);
}

function pathScanText(field: string): string {
  // Strip intact URLs before replacing markup, then scan for URLs exposed by that replacement.
  const plain = withoutUrls(normalize(field)).replace(pathMarkup, (_, token: string | undefined) => token ?? " ");
  return withoutUrls(plain);
}

const wordList = (values: unknown): values is readonly string[] =>
  Array.isArray(values) && values.every(value => typeof value === "string" && value.trim() === value && !!value);

const folded = (value: string) => value.normalize("NFKC").toLowerCase();

function markerMatcher(markers: readonly string[]) {
  if (!wordList(markers)) throw new RunError("Invalid privacy guard configuration");
  const needles = markers.map(folded);
  return (normalized: string) => {
    if (!needles.length) return false;
    const text = normalized.toLowerCase();
    return needles.some(marker => text.includes(marker));
  };
}

const xmlEscapes = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", "#x27": "'" } as const;

/** Match private markers in published text, without treating its markup or code as an answer. */
export function privacyMarkerScan(markers: readonly string[]): (text: string) => boolean {
  const matches = markerMatcher(markers);
  return text => {
    if (!markers.length) return false;
    for (let depth = 0; depth <= 3; depth++) {
      if (matches(normalize(text))) return true;
      const decoded = decodeEscapes(text)
        .replace(/&(amp|lt|gt|quot|apos|#39|#x27);/g, (_, key: keyof typeof xmlEscapes) => xmlEscapes[key])
        .replace(/\\(?:u[0-9a-fA-F]{4}|["\\/bfnrt])/g, escape => JSON.parse('"' + escape + '"') as string);
      if (decoded === text) break;
      text = decoded;
    }
    return false;
  };
}

/** `publicNames` are words that identify nothing on their own, such as the panel's member names. */
export function privacyGuard(config: {
  username: string; hostname: string; markers: readonly string[]; publicNames?: readonly string[];
}): Guard {
  const identity = [...new Set([config.username, config.hostname, config.hostname.split(".")[0] ?? ""])];
  const publicNames = config.publicNames ?? [];
  if (!identity.every(value => typeof value === "string" && value.trim().length > 0) || !wordList(publicNames)) {
    throw new RunError("Invalid privacy guard configuration");
  }
  // An account or host named exactly like a public word (a machine account named after a panel model) is no
  // private detail, and the models write that word in their own answers. Paths and every other name stay checked.
  const shared = new Set(publicNames.map(folded));
  const own = identity.filter(value => !shared.has(folded(value)));
  const names = own.length
    ? new RegExp(`(?:^|[^\\p{L}\\p{N}_])(?:${own.map(escapeRegex).join("|")})(?=$|[^\\p{L}\\p{N}_])`, "iu")
    : null;
  const matchesMarker = markerMatcher(config.markers);
  return fields => {
    for (const original of fields) {
      if (typeof original !== "string") return "scan-failed";
      let field = original;
      let pathField = original;
      // Inspect escaped links without mutating the answer bytes.
      for (let depth = 0; depth <= 3; depth++) {
        const normalized = normalize(field);
        // A decoded quote or other delimiter in a URL must not create a filesystem token.
        const outsideUrls = pathScanText(pathField);
        if (posixPath.test(outsideUrls) || otherLocalPath.test(outsideUrls)
          || knownLocalPath.test(outsideUrls)) return "local-path";
        if (email.test(normalized)) return "email";
        if (names?.test(normalized)) return "machine-identity";
        if (matchesMarker(normalized)) return "private-marker";
        const decoded = decodeEscapes(field);
        const decodedPath = decodeEscapes(outsideUrls);
        if (decoded === field && decodedPath === outsideUrls) break;
        if (depth === 3) return "scan-failed";
        pathField = decodedPath;
        field = decoded;
      }
    }
    return null;
  };
}

export function scanFields(guard: Guard, fields: readonly string[]): PrivacyReason | null {
  try { return guard(fields); } catch { return "scan-failed"; }
}

export function scanAnswerPrivacy(guard: Guard, answer: Answer, observedCitations: readonly string[] = []) {
  return scanFields(guard, [answer.text, ...answer.citations, ...observedCitations,
    answer.reportedModel ?? "", answer.finishReason ?? ""]);
}

export function scanAttemptModelPrivacy(guard: Guard, reportedModel: string | null | undefined) {
  return reportedModel ? scanFields(guard, [reportedModel]) : null;
}
