import { expect, test } from "bun:test";
import { badgeSiteOrigin } from "../site/lib/badge-data";
import { badgeSnippets } from "../site/lib/badge-display";
import { readVisibilityQuery, replaceVisibilityQuery } from "../site/lib/visibility-query";

test("badge snippets use the build-time origin, or root-relative URLs when it is absent", () => {
  const previous = process.env.STONKS_SITE_ORIGIN;
  try {
    process.env.STONKS_SITE_ORIGIN = "https://stonks-index.vercel.app/";
    expect(badgeSnippets("bitcoin", "Bitcoin", badgeSiteOrigin())).toEqual({
      Markdown: "[![AI visibility for Bitcoin on Stonks Index](https://stonks-index.vercel.app/badges/bitcoin.svg)](https://stonks-index.vercel.app/visibility/?q=bitcoin)",
      HTML: '<a href="https://stonks-index.vercel.app/visibility/?q=bitcoin"><img src="https://stonks-index.vercel.app/badges/bitcoin.svg" alt="AI visibility for Bitcoin on Stonks Index" height="20"></a>',
    });
    delete process.env.STONKS_SITE_ORIGIN;
    const snippets = badgeSnippets("bonk", '[Bonk] & "Friends"', badgeSiteOrigin());
    expect(snippets.Markdown).toBe('[![AI visibility for \\[Bonk\\] \\& "Friends" on Stonks Index](/badges/bonk.svg)](/visibility/?q=bonk)');
    expect(snippets.HTML).toBe('<a href="/visibility/?q=bonk"><img src="/badges/bonk.svg" alt="AI visibility for [Bonk] &amp; &quot;Friends&quot; on Stonks Index" height="20"></a>');
  } finally {
    if (previous === undefined) delete process.env.STONKS_SITE_ORIGIN;
    else process.env.STONKS_SITE_ORIGIN = previous;
  }
});

test("visibility prefills from q and replaces the query without adding history entries", () => {
  let url = new URL("https://example.invalid/visibility/?q=Jupiter+Exchange&view=all#find-token");
  expect(readVisibilityQuery(url.search)).toBe("Jupiter Exchange");
  const state = { key: "route" };
  const calls: string[] = [];
  const history: Pick<History, "state" | "replaceState"> = {
    state, replaceState(data, unused, next) {
      expect(data).toBe(state);
      expect(unused).toBe("");
      url = new URL(String(next), url);
      calls.push(url.href);
    },
  };
  replaceVisibilityQuery(url, history, "Bitcoin & friends");
  expect(readVisibilityQuery(url.search)).toBe("Bitcoin & friends");
  expect(url.searchParams.get("view")).toBe("all");
  expect(url.hash).toBe("#find-token");
  replaceVisibilityQuery(url, history, "");
  expect(readVisibilityQuery(url.search)).toBe("");
  expect(url.searchParams.has("q")).toBe(false);
  replaceVisibilityQuery(url, history, "");
  expect(calls).toHaveLength(2);
});
