"use client";

import { useId, useRef, useState } from "react";
import { BADGE_LABEL } from "../../src/core/badges";
import type { BadgeEntry } from "../../src/core/badges";
import { badgeLinks, badgeSnippets } from "../lib/badge-display";
import styles from "./badge-embed.module.css";

function Snippet({ format, text }: { format: string; text: string }) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Copied.");
    } catch {
      field.current?.focus();
      field.current?.select();
      setStatus("Copy manually from the selected text.");
    }
  }

  return <div className={styles.snippet}>
    <label htmlFor={id}>{format}</label>
    <textarea id={id} ref={field} rows={3} readOnly value={text} spellCheck={false} />
    <div className={styles.controls}>
      <button className="button" type="button" onClick={copy}>Copy {format}</button>
      <span role="status">{status}</span>
    </div>
  </div>;
}

export function BadgeEmbed({ badge, name, origin }: { badge: BadgeEntry; name: string; origin: string }) {
  const links = badgeLinks(badge.id);
  const snippets = badgeSnippets(badge.id, name, origin);
  return <div className={styles.badge}>
    <a className={styles.image} href={links.visibility}>
      {/* The published SVG supplies its own intrinsic width. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={links.image} height={20} alt={`${BADGE_LABEL} for ${name}: ${badge.message}`} />
    </a>
    <details>
      <summary>Embed</summary>
      {Object.entries(snippets).map(([format, text]) => <Snippet key={format} format={format} text={text} />)}
    </details>
  </div>;
}
