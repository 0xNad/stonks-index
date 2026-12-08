"use client";

import { BookOpen, Brain, CalendarDays, ChartNoAxesCombined, Coins, Ellipsis, FileCheck, Layers3, ScanSearch } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";

const pages = [
  { label: "board", href: "/", Icon: ChartNoAxesCombined },
  { label: "assets", href: "/assets/", Icon: Coins },
  { label: "visibility", href: "/visibility/", Icon: ScanSearch },
  { label: "minds", href: "/minds/", Icon: Brain, more: true },
  { label: "record", href: "/record/", Icon: Layers3 },
  { label: "snapshot", short: "week", href: "/snapshot/", Icon: CalendarDays, more: true },
  { label: "method", href: "/method/", Icon: BookOpen, more: true },
  { label: "proof", href: "/proof/", Icon: FileCheck, more: true },
] as const;

const morePages = pages.filter(page => "more" in page);
const moreId = "primary-nav-more";

export type Section = typeof pages[number]["href"] | "/feed/" | "/data/";

export function PrimaryNav({ section, prefetch }: { section?: Section; prefetch?: boolean }) {
  const nav = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (Object.hasOwn(HTMLElement.prototype, "popover")) return;
    list.current!.removeAttribute("popover");
    list.current!.hidden = true;
    button.current!.setAttribute("aria-expanded", "false");
    nav.current!.setAttribute("data-disclosure", "");
  }, []);

  function setDisclosure(open: boolean) {
    list.current!.hidden = !open;
    button.current!.setAttribute("aria-expanded", String(open));
  }

  function toggleMore() {
    if (nav.current!.hasAttribute("data-disclosure")) setDisclosure(list.current!.hidden);
  }

  function closeMore() {
    if (nav.current!.hasAttribute("data-disclosure")) setDisclosure(false);
    else if (list.current!.matches(":popover-open")) list.current!.hidePopover();
  }

  return <nav ref={nav} className="nav" aria-label="Primary">
    {pages.map(page => <Link key={page.href} href={page.href} prefetch={prefetch} aria-label={page.label}
      className={"more" in page ? "nav-desktop" : undefined}
      aria-current={section === page.href ? "page" : undefined}>
      <page.Icon aria-hidden="true" />
      <span>{page.label}</span>
    </Link>)}
    <button ref={button} className="nav-more" type="button" popoverTarget={moreId} aria-controls={moreId}
      data-current={morePages.some(page => section === page.href) || undefined} onClick={toggleMore}>
      <Ellipsis aria-hidden="true" />
      <span>More</span>
    </button>
    <ul ref={list} id={moreId} className="nav-sheet" popover="auto">
      {morePages.map(page => <li key={page.href}>
        <Link href={page.href} prefetch={prefetch} aria-current={section === page.href ? "page" : undefined}
          onClick={closeMore}>
          <page.Icon aria-hidden="true" />
          <span>{"short" in page ? page.short : page.label}</span>
        </Link>
      </li>)}
    </ul>
  </nav>;
}
