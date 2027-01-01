import Link from "next/link";
import { MessageSquare, Sparkles } from "lucide-react";
import { useFeatures } from "@/contexts/FeatureContext";
import { hasTool } from "../navigation";

/** The way to a person. It's on every help page. */
export function HelpAsk({ question, from, article }: { question?: string; from?: string | null; article?: string }) {
  const assistant = hasTool(["ai_chat"], useFeatures());
  const params = new URLSearchParams();
  if (article) params.set("about", article);
  if (from) params.set("from", from);
  // What they typed in search isn't put in the address, because it could be about their money.
  const contact = `/new/help/contact${params.size ? `?${params}` : ""}`;
  return (
    <section className="nl-help-ask" aria-labelledby="help-ask">
      <div>
        <h2 id="help-ask">{question ? "Not what you were looking for?" : "Still stuck?"}</h2>
        <p>Tell us what’s going on. Your message goes straight to the people who build this.</p>
      </div>
      <div className="nl-help-ask-actions">
        <Link className="nl-primary" href={contact}><MessageSquare size={16} aria-hidden="true" /> Send a message</Link>
        {assistant && <Link className="nl-secondary" href="/new/assistant"><Sparkles size={16} aria-hidden="true" /> Ask the Assistant</Link>}
      </div>
    </section>
  );
}
