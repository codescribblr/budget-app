import { Search } from "lucide-react";
import { helpGroups } from "@/lib/help/types";
import { SkeletonLine } from "../home-skeleton";
import { SkeletonFields } from "../skeleton-sections";
import "./help.css";

function LinkBones({ count }: { count: number }) {
  return (
    <ul className="nl-help-links">
      {Array.from({ length: count }, (_, at) => (
        <li key={at} style={{ padding: "13px 16px" }}><SkeletonLine width={`${58 - (at % 3) * 9}%`} height={16} /><SkeletonLine width={`${78 - (at % 2) * 14}%`} height={13} /></li>
      ))}
    </ul>
  );
}

export function AttentionBones() {
  return (
    <section className="nl-help-now">
      <h2>In your budget right now</h2>
      <ul>
        {[46, 34].map((width) => (
          <li key={width}>
            <div><SkeletonLine width={`${width}%`} height={17} /><SkeletonLine width={`${width + 25}%`} height={13} /></div>
            <div className="nl-help-now-links"><SkeletonLine width={96} height={36} /></div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HelpSkeleton({ view }: { view: "help" | "help-article" | "help-contact" }) {
  if (view === "help")
    return (
      <div className="nl-help">
        <h1>What do you need help with?</h1>
        <div className="nl-help-search nl-help-search-blank"><Search size={18} /><SkeletonLine width={170} height={16} /></div>
        <AttentionBones />
        <div className="nl-help-groups">
          {Object.values(helpGroups).map(({ title, detail }) => <section key={title}><h2>{title}</h2><p>{detail}</p><LinkBones count={4} /></section>)}
        </div>
      </div>
    );
  if (view === "help-contact")
    return (
      <div className="nl-help nl-help-contact">
        <SkeletonLine width={90} height={18} />
        <h1>Send us a message</h1>
        <section className="nl-panel"><SkeletonFields count={2} /></section>
      </div>
    );
  return (
    <div className="nl-help nl-help-article">
      <SkeletonLine width={90} height={18} />
      <SkeletonLine width="62%" height={34} />
      <div><SkeletonLine height={18} /><SkeletonLine width="82%" height={18} /></div>
      <ol className="nl-help-steps">
        {[0, 1, 2].map((at) => <li key={at}><SkeletonLine width={`${38 + at * 6}%`} height={17} /><SkeletonLine width="88%" /></li>)}
      </ol>
      <LinkBones count={2} />
    </div>
  );
}
