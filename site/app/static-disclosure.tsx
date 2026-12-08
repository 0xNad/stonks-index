"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

export function StaticDisclosure<T>({ title, url, children, className, anchorId, reveal }: {
  title: string;
  url: string;
  children: (data: T) => ReactNode;
  className?: string;
  anchorId?: string;
  reveal?: boolean;
}) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ data: T } | "loading" | "error">("loading");

  useEffect(() => {
    if (!reveal || !disclosure.current) return;
    disclosure.current.open = true;
    if (anchorId) disclosure.current.scrollIntoView({ block: "start" });
  }, [reveal, anchorId]);

  useEffect(() => {
    if (!attempt) return;
    const request = new AbortController();
    void fetch(url, { signal: request.signal }).then(async response => {
      if (!response.ok) throw new Error(`Detail returned HTTP ${response.status}`);
      const data = await response.json() as T;
      if (!request.signal.aborted) setState({ data });
    }).catch(() => {
      if (!request.signal.aborted) setState("error");
    });
    return () => request.abort();
  }, [url, attempt]);

  return <details ref={disclosure} id={anchorId} className={className} onToggle={event => {
    if (event.currentTarget.open) setAttempt(previous => previous || 1);
  }}>
    <summary>{title}</summary>
    {state === "loading" ? (attempt > 0 && <p role="status">Loading…</p>) : state === "error" ? <>
      <p role="status">This content could not be loaded.</p>
      <button className="chip" type="button" onClick={() => {
        setState("loading");
        setAttempt(previous => previous + 1);
      }}>Retry</button>
    </> : children(state.data)}
  </details>;
}
