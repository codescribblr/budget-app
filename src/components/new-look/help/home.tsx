"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Search, X } from "lucide-react";
import { articlesFor, helpArticles } from "@/lib/help/articles";
import { findHelp } from "@/lib/help/search";
import { helpGroups, type HelpGroup } from "@/lib/help/types";
import { pageName } from "../page-name";
import { HelpAsk } from "./ask";
import { HelpAttention } from "./attention";
import { ArticleLinks } from "./parts";
import "./help.css";

const groups = Object.entries(helpGroups) as [HelpGroup, (typeof helpGroups)[HelpGroup]][];

export function HelpHome() {
  const from = useSearchParams().get("from");
  const page = from ? pageName(from) : null;
  const [query, setQuery] = useState("");
  const typed = query.trim();
  const found = useMemo(() => findHelp(typed), [typed]);
  const here = useMemo(() => (page ? articlesFor(from!) : []), [from, page]);
  return (
    <div className="nl-help">
      {page && <Link href={from!} className="nl-help-back"><ArrowLeft size={16} aria-hidden="true" /> Back to {page}</Link>}
      <h1>What do you need help with?</h1>
      <div className="nl-help-search">
        <Search size={18} aria-hidden="true" />
        <input
          type="text" role="searchbox" aria-label="Search help" aria-controls="help-results" value={query} onChange={(event) => setQuery(event.target.value)}
          placeholder="Try “my balance is wrong”" autoComplete="off" maxLength={120} enterKeyHint="search"
        />
        {query && <button type="button" aria-label="Clear search" onClick={() => setQuery("")}><X size={18} aria-hidden="true" /></button>}
      </div>
      <p className="sr-only" role="status">{!typed ? "" : found.length === 1 ? "1 article found" : `${found.length} articles found`}</p>
      <div id="help-results">
        {typed ? (
          <>
            {found.length ? (
              <section aria-label="Results"><ArticleLinks articles={found} /></section>
            ) : (
              <section className="nl-help-none">
                <h2>Nothing matches “{typed}”</h2>
                <p>Try fewer words, or send us the question.</p>
              </section>
            )}
            <HelpAsk question={typed} from={from} />
          </>
        ) : (
          <>
            <HelpAttention />
            {here.length > 0 && (
              <section aria-labelledby="help-here">
                <h2 id="help-here">About {page}</h2>
                <ArticleLinks articles={here} />
              </section>
            )}
            <div className="nl-help-groups">
              {groups.map(([group, { title, detail }]) => (
                <section key={group} aria-labelledby={`help-${group}`}>
                  <h2 id={`help-${group}`}>{title}</h2>
                  <p>{detail}</p>
                  <ArticleLinks articles={helpArticles.filter((article) => article.group === group)} />
                </section>
              ))}
            </div>
            <HelpAsk from={from} />
          </>
        )}
      </div>
    </div>
  );
}
