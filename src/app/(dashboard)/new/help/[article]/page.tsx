import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { HelpArticleView } from "@/components/new-look/help/article";
import { APP_NAME } from "@/lib/branding";
import { helpArticle } from "@/lib/help/articles";

type Props = { params: Promise<{ article: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const article = helpArticle((await params).article);
  return { title: `${article?.title ?? "Help"} | ${APP_NAME}` };
}

export default async function Page({ params }: Props) {
  const { article } = await params;
  if (!helpArticle(article)) redirect("/new/help");
  return <HelpArticleView slug={article} />;
}
