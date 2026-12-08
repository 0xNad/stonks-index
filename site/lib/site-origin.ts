export function siteOrigin(): string {
  const value = process.env.STONKS_SITE_ORIGIN?.trim();
  if (!value) return "";
  const url = URL.parse(value);
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:") || url.href !== `${url.origin}/`) {
    throw new Error("STONKS_SITE_ORIGIN must be an HTTP(S) origin");
  }
  return url.origin;
}
