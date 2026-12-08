import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { ImageResponse } from "next/og";
import { homeTitle } from "./share-content";
import type { ShareContent } from "./share-content";
import { editorialShare, shareSiteName, shareSize } from "./share-metadata";
import { siteOrigin } from "./site-origin";
import { stampInk, stonksArtwork, verdictMood } from "./stonks-guy";

const site = basename(process.cwd()) === "site" ? process.cwd() : join(process.cwd(), "site");
// Resolve the same palette as the inline mascot to literals for the share renderer.
const tokens = new Map(Array.from(readFileSync(join(site, "app", "tokens.css"), "utf8")
  .matchAll(/^\s*--([\w-]+):\s*([^;]+);/gm), ([, key, value]) => [key, value]));

function token(name: string) {
  const value = tokens.get(name);
  if (!value) throw new Error(`Missing share image token: ${name}`);
  return value;
}

const units = (name: string) => Number.parseFloat(token(name));
// Satori takes a single font name and uncompressed fonts. Keep these out of the web font stack.
const fonts = [
  { name: "Caladea", weight: 700, file: "caladea-bold.ttf" },
  { name: "Open Sans", weight: 400, file: "open-sans-latin-400.ttf" },
  { name: "Barlow Condensed", weight: 800, file: "barlow-condensed-latin-800.ttf" },
].map(({ file, ...font }) => ({
  ...font, weight: font.weight as 400 | 700 | 800, data: readFileSync(join(site, "fonts", file)),
}));

export function shareImage({ heading, eyebrow, detail, picks, index, attentionLine }: ShareContent) {
  const origin = siteOrigin();
  const host = origin ? new URL(origin).host : "stonks-index.vercel.app";
  const mood = verdictMood(index?.band);
  const gap = units("share-gap");
  const rule = `${token("rule-size")} solid ${token("line")}`;
  const stamp = token(stampInk(mood));
  const hasPicks = !!picks?.length;
  const isHomeTitle = heading === homeTitle;

  return new ImageResponse(
    <div style={{
      display: "flex", flexDirection: "column", background: token("ground"), color: token("ink"),
      width: "100%", height: "100%", padding: `${token("share-inset")}px ${token("share-padding")}px`,
      fontFamily: "Open Sans",
    }}>
      <div style={{
        display: "flex", borderBottom: rule, paddingBottom: gap, fontFamily: "Barlow Condensed",
        fontSize: units("share-wordmark"), fontWeight: 800, textTransform: "uppercase",
      }}>
        {shareSiteName}
      </div>
      <div style={{ display: "flex", flex: 1, flexDirection: "column", justifyContent: "center", gap }}>
        <div style={{ display: "flex", alignItems: "center", gap, background: token("quiet"), padding: units("share-inset") }}>
          <div style={{ display: "flex", flex: 1, flexDirection: "column", gap }}>
            {eyebrow && <div style={{ display: "flex", color: token("ink-2"), fontSize: units("share-label") }}>{eyebrow}</div>}
            <div style={{
              display: "flex", fontFamily: "Caladea", fontWeight: 700,
              fontSize: units(heading.length > 50 || hasPicks ? "share-heading-long" : "share-heading"),
              lineHeight: Number(token("leading-display")), wordBreak: "break-word",
              whiteSpace: isHomeTitle ? "pre" : "normal",
            }}>
              {isHomeTitle ? heading.replace("models ", "models\n") : heading}
            </div>
            {detail && <div style={{ display: "flex", color: token("ink-2"), fontSize: units("share-detail") }}>
              {detail}
            </div>}
          </div>
          {stonksArtwork({ mood, size: units("share-character"), decorative: true, id: "share-portrait", token })}
        </div>
        {hasPicks && <div style={{ display: "flex", gap }}>
          {picks.map(({ ticker, agreement }, i) => <div key={i} style={{
            display: "flex", flexDirection: "column", flex: 1, minWidth: 0,
            padding: `${token("space-8")} ${token("space-16")}`, border: rule, borderRadius: units("card-radius"),
          }}>
            <div style={{ display: "flex", fontSize: units(ticker.length > 12 ? "share-label" : "share-ticker"), wordBreak: "break-word" }}>
              {ticker}
            </div>
            <div style={{ display: "flex", color: token("ink-2"), fontSize: units("share-label") }}>{agreement}</div>
          </div>)}
        </div>}
        {attentionLine && <div style={{ display: "flex", color: token("ink-2"), fontSize: units("share-label") }}>
          {attentionLine}
        </div>}
        {index && <div style={{ display: "flex", alignItems: "center", gap, fontSize: units("share-detail") }}>
          <div style={{ display: "flex" }}>Stonks Index {index.value}</div>
          {index.band && <div style={{
            display: "flex", alignItems: "center", padding: token("space-3"), border: `${token("rule-size")} solid ${stamp}`,
            borderRadius: units("control-radius"), transform: `rotate(${token("stamp-angle")})`,
          }}>
            <div style={{
              display: "flex", alignItems: "center", gap: units("space-4"), border: `${token("rule-size")} solid ${stamp}`,
              color: stamp, padding: `0 ${token("space-8")}`, fontFamily: "Barlow Condensed", fontWeight: 800,
              textTransform: "uppercase", fontSize: units("share-label"),
            }}>
              {stonksArtwork({ mood, size: units("share-stamp-character"), decorative: true, id: "share-stamp", token })}
              {index.band}
            </div>
          </div>}
        </div>}
      </div>
      <div style={{
        display: "flex", justifyContent: "space-between", color: token("ink-2"), fontSize: units("share-label"),
        borderTop: rule, paddingTop: gap,
      }}>
        <div>{host}</div>
        <div>Not advice</div>
      </div>
    </div>,
    { ...shareSize, fonts },
  );
}

export function editorialImage(path: Parameters<typeof editorialShare>[0]) {
  return shareImage(editorialShare(path));
}
