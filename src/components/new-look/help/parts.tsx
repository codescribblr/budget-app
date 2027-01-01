import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { textParts } from "@/lib/help/text";
import type { HelpArticle } from "@/lib/help/types";

/** Article text, with its bold labels and links. */
export function HelpText({ children }: { children: string }) {
  return textParts(children).map(({ text, bold, href }, at) =>
    bold ? <strong key={at}>{text}</strong>
      : href ? (href.startsWith("/") || href.startsWith("#") ? <Link key={at} href={href}>{text}</Link> : <a key={at} href={href}>{text}</a>)
        : text);
}

export function ArticleLinks({ articles }: { articles: HelpArticle[] }) {
  return (
    <ul className="nl-help-links">
      {articles.map(({ slug, title, summary }) => (
        <li key={slug}>
          <Link href={`/new/help/${slug}`}>
            <span><strong>{title}</strong><small>{summary}</small></span>
            <ChevronRight size={16} aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
