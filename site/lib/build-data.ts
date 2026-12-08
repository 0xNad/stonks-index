import { basename, dirname, join } from "node:path";

export function siteDataDirectory(): string {
  const cwd = process.cwd();
  return process.env.STONKS_SITE_DATA_DIR ?? join(basename(cwd) === "site" ? dirname(cwd) : cwd, "data");
}
