import type { Metadata } from "next";
import { FEED_RSS } from "../../src/core/feed";
import { projectSummary } from "./public-data";
import { shareImageAlt } from "./share-content";
import type { ShareContent } from "./share-content";
import { siteOrigin } from "./site-origin";

export const shareSize = { width: 1200, height: 630 };
export const shareImageType = "image/png";
export const shareSiteName = "Stonks Index";
export const rssAlternate = { "application/rss+xml": [{ url: `/${FEED_RSS}`, title: shareSiteName }] };

// Next converts image strings to absolute URLs even when metadataBase is unset.
// Its image resolver keeps URL objects and its tag renderer stringifies them.
class RelativeImageUrl extends URL {
  override toString() { return this.pathname; }
}

export function shareMetadata(path: string, title: string, description: string, content: ShareContent): Metadata {
  const imagePath = `${path}opengraph-image`;
  const image = {
    url: siteOrigin() ? imagePath : new RelativeImageUrl(imagePath, "https://example.invalid"),
    type: shareImageType, ...shareSize, alt: shareImageAlt(content),
  };
  return {
    title, description, alternates: { canonical: path, types: rssAlternate },
    openGraph: { type: "website", siteName: shareSiteName, title, description, url: path, images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export const editorialPages = {
  "/assets/": ["Assets", "Browse assets named by the AI panel, with market context and returns after majority picks."],
  "/data/": ["Data", "Download published picks, coverage, market context and proof-linked round data."],
  "/feed/": ["Feed", "Follow each published round and its majority picks via JSON or RSS."],
  "/house/": ["House question", "Read the AI panel’s unscored answers to the house question about STONKS."],
  "/method/": ["Method", "Read the questions, model pins and rules Stonks Index uses to measure and score answers."],
  "/minds/": ["Minds", "Compare how each AI model answers, repeats its picks and cites sources."],
  "/proof/": ["Proof", "Verify each round’s published answers against its Solana memo."],
  "/record/": ["Record", "See how the models’ majority picks performed at 1, 3 and 7 days."],
  "/snapshot/": ["Weekly snapshot", "See seven days of open answers, changes in pick share and each model’s most-picked asset."],
} as const;

export function editorialShare(path: keyof typeof editorialPages): ShareContent {
  return { heading: editorialPages[path][0], detail: projectSummary };
}

export function editorialMetadata(path: keyof typeof editorialPages): Metadata {
  const [title, description] = editorialPages[path];
  return shareMetadata(path, title, description, editorialShare(path));
}
