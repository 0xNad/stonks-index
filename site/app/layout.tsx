import type { Metadata } from "next";
import type { ReactNode } from "react";
import { homeDescription } from "../lib/share-content";
import { rssAlternate, shareSiteName } from "../lib/share-metadata";
import { siteOrigin } from "../lib/site-origin";
import "./tokens.css";
import "./site.css";

const origin = siteOrigin();

export const metadata: Metadata = {
  metadataBase: origin ? new URL(origin) : null,
  title: { default: shareSiteName, template: `%s · ${shareSiteName}` },
  description: homeDescription,
  alternates: { types: rssAlternate },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
