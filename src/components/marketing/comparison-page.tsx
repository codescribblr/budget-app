import type { ReactNode } from "react";
import Link from "next/link";
import { APP_NAME, SUPPORT_EMAIL } from "@/lib/branding";
import { ArticlePage, type ArticleSection } from "./article-page";
import { comparisons, type Competitor } from "./comparisons";
import styles from "./article.module.css";

type ComparisonPageProps = {
  competitor: Competitor;
  lead: ReactNode;
  /** When someone last checked every claim against the competitor's own site. */
  checked: string;
  chooseJarback: string[];
  chooseCompetitor: string[];
  rows: [feature: string, jarback: ReactNode, competitor: ReactNode][];
  sections: ArticleSection[];
  sources: [label: string, href: string][];
};

export function ComparisonPage(page: ComparisonPageProps) {
  const { competitor, checked } = page;
  const choices = [[APP_NAME, page.chooseJarback], [competitor, page.chooseCompetitor]] as const;
  return (
    <ArticlePage
      title={<>{APP_NAME} <em>vs. {competitor}</em></>}
      lead={page.lead}
      note={`Prices and features checked ${checked}`}
      artwork="compass"
      sections={[
        {
          id: "which-one",
          title: "Which one should you choose?",
          content: (
            <div className={styles.choices}>
              {choices.map(([name, reasons]) => (
                <div key={name}>
                  <h3>Choose <span>{name}</span> if you want</h3>
                  <ul>{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
                </div>
              ))}
            </div>
          ),
        },
        {
          id: "side-by-side",
          title: "Side by side",
          content: (
            // The phone layout changes how rows display, which can drop table
            // semantics, so the roles are written out.
            <table role="table" className={`${styles.table} ${styles.compare}`}>
              <caption className="sr-only">{APP_NAME} and {competitor} compared</caption>
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col"><span className="sr-only">Feature</span></th>
                  <th role="columnheader" scope="col">{APP_NAME}</th>
                  <th role="columnheader" scope="col">{competitor}</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {page.rows.map(([feature, jarback, other]) => (
                  <tr role="row" key={feature}>
                    <th role="rowheader" scope="row">{feature}</th>
                    <td role="cell">{jarback}</td>
                    <td role="cell">{other}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ),
        },
        ...page.sections,
        {
          id: "how-we-compared",
          title: "How we compared them",
          content: (
            <>
              <p>
                We make {APP_NAME}, so read this with that in mind. The {competitor} details come from its own website, checked on {checked}. Prices are in US dollars and can change, so look at both sites before you pay for either one.
              </p>
              <ul>
                {page.sources.map(([label, href]) => <li key={href}><a href={href}>{label}</a></li>)}
              </ul>
              <p>
                Spotted something out of date? Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> and we’ll fix it. {APP_NAME} isn’t affiliated with {competitor}, and {competitor} is a trademark of its owner.
              </p>
            </>
          ),
        },
        {
          id: "other-comparisons",
          title: "Other comparisons",
          content: (
            <ul>
              {comparisons.filter(other => other.competitor !== competitor).map(other => (
                <li key={other.href}><Link href={other.href}>{APP_NAME} vs. {other.competitor}</Link></li>
              ))}
            </ul>
          ),
        },
      ]}
    />
  );
}
