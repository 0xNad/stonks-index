import Link from "next/link";
import type { ReactNode } from "react";
import { StonksGuy } from "../lib/stonks-guy";
import { PrimaryNav } from "./primary-nav";
import type { Section } from "./primary-nav";

export function Screen({ section, title, intro, introClassName, eyebrow, headingAside, children, prefetch }: {
  section?: Section;
  title: ReactNode;
  intro?: ReactNode;
  introClassName?: string;
  eyebrow?: ReactNode;
  headingAside?: ReactNode;
  children?: ReactNode;
  prefetch?: boolean;
}) {
  return <>
    <a className="skip-link" href="#content">Skip to content</a>
    <header className="site-header">
      <div className="shell header-inner">
        <Link className="wordmark" href="/" prefetch={prefetch}><StonksGuy mood="neutral" size="var(--character-logo)" decorative />
          <span>stonks <b>index</b></span></Link>
        <PrimaryNav section={section} prefetch={prefetch} />
      </div>
    </header>
    <main className="shell main">
      <div className="page-head">
        <div>
          {eyebrow && <div className="page-eyebrow">{eyebrow}</div>}
          <h1 id="content" tabIndex={-1}>{title}</h1>
          {intro && <p className={introClassName ? `page-intro ${introClassName}` : "page-intro"}>{intro}</p>}
        </div>
        {headingAside && <div className="heading-aside">{headingAside}</div>}
      </div>
      {children}
    </main>
    <footer className="site-footer">
      <div className="shell footer-inner">
        <span>This is what the machines say. It is not advice.</span>
        <Link href="/house/" prefetch={prefetch}>House question</Link>
        <Link href="/feed/" prefetch={prefetch} aria-current={section === "/feed/" ? "page" : undefined}>Feed</Link>
        <Link href="/data/" prefetch={prefetch} aria-current={section === "/data/" ? "page" : undefined}>Data</Link>
      </div>
    </footer>
  </>;
}

export function EmptyState({ title, children, mascot = false }: { title: string; children?: ReactNode; mascot?: boolean }) {
  return <section className="panel empty">
    {mascot && <StonksGuy mood="neutral" size="var(--character-empty)" decorative />}
    <h2>{title}</h2>
    {children}
  </section>;
}
