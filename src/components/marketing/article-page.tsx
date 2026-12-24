import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUp, ChevronDown } from "lucide-react";
import { Footer, PublicLayout } from "./public-layout";
import { SiteNav } from "./home-interactions";
import legal from "./legal.module.css";
import styles from "./article.module.css";

export type ArticleSection = { id: string; title: string; content: ReactNode };

type ArticlePageProps = {
  title: ReactNode;
  lead: ReactNode;
  note?: string;
  artwork: "envelope" | "compass";
  sections: ArticleSection[];
};

/** Guides and comparisons, in the same reading layout as the legal pages. */
export function ArticlePage({ title, lead, note, artwork, sections }: ArticlePageProps) {
  const index = (
    <ol>
      {sections.map(section => (
        <li key={section.id}><a href={`#${section.id}`}>{section.title}</a></li>
      ))}
    </ol>
  );
  return (
    <PublicLayout>
      <SiteNav />
      <main className={legal.legal}>
        <div className={`${legal.hero} ${styles.hero}`}>
          <div>
            <h1>{title}</h1>
            <p className={styles.lead}>{lead}</p>
            {note && <p>{note}</p>}
          </div>
          <div className={styles[artwork]} aria-hidden />
        </div>
        <div className={legal.columns}>
          <nav aria-label="On this page" className={legal.index}>
            <div><p>On this page</p>{index}</div>
            <details>
              <summary>On this page <ChevronDown size={18} aria-hidden /></summary>
              {index}
            </details>
          </nav>
          <article className={styles.article}>
            {sections.map(({ id, title: heading, content }) => (
              <section id={id} key={id} tabIndex={-1}>
                <h2>{heading}</h2>
                {content}
              </section>
            ))}
            <div className={`${legal.links} ${styles.end}`}>
              <Link className="nl-primary" href="/signup">Get started free <ArrowRight size={18} aria-hidden /></Link>
              <a href="#top">Back to top <ArrowUp size={17} aria-hidden /></a>
            </div>
          </article>
        </div>
      </main>
      <Footer />
    </PublicLayout>
  );
}
