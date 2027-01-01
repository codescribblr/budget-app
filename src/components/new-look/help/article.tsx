"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useFeatures } from "@/contexts/FeatureContext";
import { helpArticle } from "@/lib/help/articles";
import type { HelpArticle } from "@/lib/help/types";
import { useBudget } from "../budget-context";
import { hasTool } from "../navigation";
import { HelpAsk } from "./ask";
import { Helpful } from "./helpful";
import { HelpNumbersPanel } from "./numbers";
import { ArticleLinks, HelpText } from "./parts";
import "./help.css";

export function HelpArticleView({ slug }: { slug: string }) {
  const article = helpArticle(slug)!;
  const { title, answer, numbers, action, steps, stepsTitle = "What to do", more, related } = article;
  const off = useToolOff(article), section = useSection(slug);
  return (
    <div className="nl-help nl-help-article">
      <Link href="/new/help" className="nl-help-back"><ArrowLeft size={16} aria-hidden="true" /> All help</Link>
      <article>
        <h1>{title}</h1>
        <p className="nl-help-answer"><HelpText>{answer}</HelpText></p>
        {off}
        <Viewing article={article} />
        {numbers && <HelpNumbersPanel kind={numbers} />}
        {steps && (
          <section aria-labelledby="help-steps">
            <h2 id="help-steps">{stepsTitle}</h2>
            <ol className="nl-help-steps">
              {steps.map((step) => <li key={step.title}><h3>{step.title}</h3><p><HelpText>{step.text}</HelpText></p></li>)}
            </ol>
          </section>
        )}
        {action && !off && <Link className="nl-primary" href={action.href}>{action.label} <ArrowRight size={16} aria-hidden="true" /></Link>}
        {more && (
          <section aria-labelledby="help-more">
            <h2 id="help-more">Good to know</h2>
            <dl className="nl-help-more">
              {more.map(({ id, title, text }) => <div key={title} id={id} data-here={id && id === section ? true : undefined}><dt>{title}</dt><dd><HelpText>{text}</HelpText></dd></div>)}
            </dl>
          </section>
        )}
      </article>
      <Helpful key={slug} slug={slug} />
      <section aria-labelledby="help-related">
        <h2 id="help-related">Related</h2>
        <ArticleLinks articles={related.map((other) => helpArticle(other)!)} />
      </section>
      <HelpAsk article={slug} />
    </div>
  );
}

/** The part a link named. The page isn't there yet when the browser looks for it, so this goes to it. */
function useSection(slug: string) {
  const [section, setSection] = useState("");
  useEffect(() => {
    const go = () => {
      const id = window.location.hash.slice(1);
      setSection(id);
      if (helpArticle(slug)?.more?.some((part) => part.id === id)) document.getElementById(id)?.scrollIntoView({ block: "center" });
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, [slug]);
  return section;
}

/** Says so when the article is about a tool this budget doesn't use. Its button would only open a page that says the same. */
function useToolOff({ needs }: HelpArticle) {
  const tools = useFeatures(), role = useRole();
  if (tools.loading || tools.error || !tools.features.length || hasTool(needs, tools)) return null;
  const about = tools.features.filter(({ key }) => needs!.includes(key));
  const names = about.map(({ name }) => name).join(" or ");
  const premium = !tools.hasPremium && about.every(({ requiresPremium }) => requiresPremium);
  return (
    <p className="nl-help-note">
      This budget isn’t using <strong>{names}</strong>{premium && ", which needs Premium"}.{" "}
      {role && role !== "owner" ? "The budget’s owner can turn it on."
        : <Link href={premium ? "/new/settings/subscription" : "/new/settings/features"}>{premium ? "See what Premium includes" : "Turn it on"}</Link>}
    </p>
  );
}

function Viewing({ article }: { article: HelpArticle }) {
  if (useRole() !== "viewer" || article.group === "account" || article.slug === "share-budget") return null;
  return <p className="nl-help-note">You can look at this budget but not change it, so someone who can will need to do this part.</p>;
}

function useRole() {
  const { data } = useBudget();
  return data?.identity.accounts.find(({ accountId }) => accountId === data.identity.activeAccountId)?.role;
}
