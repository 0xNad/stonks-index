"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

type Props = { children: ReactNode; className?: string } &
  ({ label: string; labelId?: never } | { labelId: string; label?: never });

export function TableScroll({ children, className, label, labelId }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const region = viewport.current!;
    const outer = frame.current!;
    const updateEdges = () => {
      outer.toggleAttribute("data-scroll-start", region.scrollLeft > 1);
      outer.toggleAttribute("data-scroll-end", region.scrollWidth - region.clientWidth - region.scrollLeft > 1);
    };
    const observer = new ResizeObserver(updateEdges);
    observer.observe(region);
    if (region.firstElementChild) observer.observe(region.firstElementChild);
    region.addEventListener("scroll", updateEdges, { passive: true });
    updateEdges();
    return () => {
      observer.disconnect();
      region.removeEventListener("scroll", updateEdges);
    };
  }, []);

  return <div ref={frame} className={className ? `table-scroll ${className}` : "table-scroll"}>
    <div ref={viewport} className="table-scroll-viewport" role="region" aria-label={label}
      aria-labelledby={labelId} tabIndex={0}>{children}</div>
  </div>;
}
