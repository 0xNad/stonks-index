import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";

const config: NextConfig = {
  output: "export",
  trailingSlash: true,
  devIndicators: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default function nextConfig(phase: string): NextConfig {
  if (phase === PHASE_PRODUCTION_BUILD && !process.env.STONKS_SITE_ORIGIN?.trim()) {
    console.warn("STONKS_SITE_ORIGIN is unset. Share previews use relative URLs.");
  }
  return config;
}
