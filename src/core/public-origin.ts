import { RunError } from "./errors";

export function publicationOrigin(value?: string): string {
  const url = URL.parse(value?.trim() || "https://stonks-index.vercel.app");
  if (!url || !["http:", "https:"].includes(url.protocol) || url.href !== url.origin + "/") {
    throw new RunError("STONKS_SITE_ORIGIN must be an HTTP(S) origin");
  }
  return url.origin;
}
