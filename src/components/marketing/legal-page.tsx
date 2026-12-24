import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUp, ChevronDown } from "lucide-react";
import { Footer, PublicLayout } from "./public-layout";
import { SiteNav } from "./home-interactions";
import styles from "./legal.module.css";

type Section = { id: string; title: string; content: ReactNode };

type LegalPageProps = {
  privacy?: boolean;
  /** Date the wording last changed, as YYYY-MM-DD. */
  updated: string;
  sections: Section[];
};

export function LegalPage({ privacy = false, updated, sections }: LegalPageProps) {
  const index = (
    <ol>
      {sections.map(({ id, title }, i) => (
        <li key={id}>
          <a href={`#${id}`}><span aria-hidden>{String(i + 1).padStart(2, "0")}</span>{title}</a>
        </li>
      ))}
    </ol>
  );
  return (
    <PublicLayout>
      <SiteNav />
      <main className={styles.legal}>
        <div className={styles.hero}>
          <div>
            <h1>{privacy ? <>Privacy <em>Policy</em></> : <>Terms of <em>Service</em></>}</h1>
            <p>Last updated {new Date(updated).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })}</p>
          </div>
          <div className={privacy ? styles.lock : styles.book} aria-hidden />
        </div>
        <div className={styles.columns}>
          <nav aria-label="On this page" className={styles.index}>
            <div><p>On this page</p>{index}</div>
            <details>
              <summary>On this page <ChevronDown size={18} aria-hidden /></summary>
              {index}
            </details>
          </nav>
          <article>
            {sections.map(({ id, title, content }) => (
              <section id={id} key={id} tabIndex={-1}>
                <h2>{title}</h2>
                {content}
              </section>
            ))}
            <div className={styles.links}>
              <a href="#top">Back to top <ArrowUp size={17} aria-hidden /></a>
              <Link href={privacy ? "/terms" : "/privacy"}>{privacy ? "Terms of service" : "Privacy policy"} <ArrowRight size={17} aria-hidden /></Link>
            </div>
          </article>
        </div>
      </main>
      <Footer />
    </PublicLayout>
  );
}
