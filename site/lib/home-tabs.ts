"use client";

import { createElement, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import styles from "./home.module.css";
import { questionTabHash } from "./question-tab";

export function HomeTabs({ questions }: { questions: { id: string; label: string; panel: ReactNode }[] }) {
  const prefix = useId();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const [selected, select] = useState(0);

  // Keyed on the question ids, so selecting a tab never re-applies an older link.
  const order = questions.map(({ id }) => id).join("\n");
  useEffect(() => {
    const ids = order.split("\n");
    function openLinkedTab() {
      const index = ids.findIndex(id => questionTabHash(id) === window.location.hash);
      if (index < 0) return;
      select(index);
      tabs.current[index]?.scrollIntoView({ block: "start" });
    }
    // A link to the hash already in the address bar fires no hashchange, so a repeated click opens its tab here.
    function openRepeatedLink(event: MouseEvent) {
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (link?.getAttribute("href") === window.location.hash) openLinkedTab();
    }
    openLinkedTab();
    window.addEventListener("hashchange", openLinkedTab);
    document.addEventListener("click", openRepeatedLink);
    return () => {
      window.removeEventListener("hashchange", openLinkedTab);
      document.removeEventListener("click", openRepeatedLink);
    };
  }, [order]);

  function handleKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const step = rtl ? -1 : 1;
    const total = questions.length;
    const targets: Record<string, number> = {
      ArrowRight: (index + step + total) % total,
      ArrowLeft: (index - step + total) % total,
      Home: 0,
      End: total - 1,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    const next = targets[event.key]!;
    select(next);
    tabs.current[next]?.focus();
  }

  return createElement("div", null,
    createElement("div", { className: styles.tabs, role: "tablist", "aria-label": "Questions" },
      questions.map(({ id, label }, index) => createElement("button", {
        key: id, id: `${prefix}-${id}`, type: "button", role: "tab",
        "aria-selected": index === selected, "aria-controls": `${prefix}-panel-${id}`, tabIndex: index === selected ? 0 : -1,
        ref: (tab: HTMLButtonElement | null) => { tabs.current[index] = tab; },
        onClick: () => select(index),
        onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => handleKey(event, index),
      }, label))),
    questions.map(({ id, panel }, index) => createElement("div", {
      key: id, id: `${prefix}-panel-${id}`, role: "tabpanel", "aria-labelledby": `${prefix}-${id}`, hidden: index !== selected, tabIndex: 0,
    }, panel)));
}
