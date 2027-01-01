"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { SUPPORT_EMAIL } from "@/lib/branding";
import { helpArticle } from "@/lib/help/articles";
import { FeedbackForm, useFeedback } from "../feedback-form";
import { pageName } from "../page-name";
import "./help.css";

const kinds = [
  ["problem", "I’m stuck, or something isn’t working"],
  ["missing", "I can’t find something I need"],
  ["suggestion", "I have an idea"],
] as const;

export function HelpContact() {
  const params = useSearchParams();
  const article = helpArticle(params.get("about") ?? "");
  const from = params.get("from"), page = from && pageName(from) ? from : null;
  const feedback = useFeedback(article ? `/new/help/${article.slug}` : page ?? "/new/help", "problem");
  const [sent, setSent] = useState(false);
  const done = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (sent) done.current?.focus(); }, [sent]);
  const back = article ? { href: `/new/help/${article.slug}`, label: article.title } : { href: "/new/help", label: "All help" };
  return (
    <div className="nl-help nl-help-contact">
      <Link href={back.href} className="nl-help-back"><ArrowLeft size={16} aria-hidden="true" /> {back.label}</Link>
      {sent ? (
        <section className="nl-help-sent">
          <h1 ref={done} tabIndex={-1}>We got your message</h1>
          <p>Thanks for writing. If we have a question or an answer for you, we’ll email the address you sign in with.</p>
          <div>
            <Link className="nl-primary" href={page ?? "/new"}>Back to {page ? pageName(page) : "Home"}</Link>
            <button className="nl-secondary" onClick={() => setSent(false)}>Send another</button>
          </div>
        </section>
      ) : (
        <>
          <h1>Send us a message</h1>
          <p className="nl-help-answer">It goes straight to the people who build this. Tell us what you were trying to do and what happened instead.</p>
          <section className="nl-panel">
            <FeedbackForm
              feedback={feedback}
              kinds={kinds}
              kindLabel="What’s it about?"
              label="Your message"
              placeholder="I was trying to…"
              note={<>We’ll see which budget you’re in and {article ? "the help page" : page ? `that you came from ${pageName(page)}` : "that you wrote from Help"}, but not your balances or transactions. Please leave out account numbers.</>}
              submit="Send message"
              onSent={() => setSent(true)}
            />
          </section>
          <p className="nl-help-email">You can also email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
        </>
      )}
    </div>
  );
}
