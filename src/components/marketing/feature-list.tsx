"use client";

import { useState } from "react";
import { Check, Crown, Search, X } from "lucide-react";
import { catalog } from "./feature-catalog";
import styles from "./features.module.css";

const filters = [
  ["all", "All features"],
  ["both", "Free"],
  ["premium", "Premium extras"],
] as const;

export function FeatureList() {
  const [filter, setFilter] = useState<typeof filters[number][0]>("all");
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().trim().split(/\s+/);
  const groups = catalog.map(group => ({
    ...group,
    features: group.features.filter(([title, detail, tier]) => {
      const text = `${group.title} ${title} ${detail}`.toLowerCase();
      return (filter === "all" || tier === filter) && words.every(word => text.includes(word));
    }),
  })).filter(group => group.features.length);
  const count = groups.reduce((total, group) => total + group.features.length, 0);

  return (
    <section className={styles.directory} id="compare" aria-labelledby="directory-heading">
      <h2 id="directory-heading">Compare <em>features.</em></h2>
      <p>Premium includes everything on Free. Some tools need to be turned on in Settings.</p>
      <div className={styles.tools}>
        <div role="group" aria-label="Filter features by plan" className={styles.filters}>
          {filters.map(([key, label]) => (
            <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>
          ))}
        </div>
        <div className={styles.search}>
          <Search size={18} aria-hidden />
          <input aria-label="Search features" placeholder="Search features" value={query}
            onChange={event => setQuery(event.target.value)} />
          {query && <button aria-label="Clear search" onClick={() => setQuery("")}><X size={17} aria-hidden /></button>}
        </div>
      </div>
      <div className={styles.columns}>
        <div className={styles.index}>
          <p role="status">{count === 1 ? "1 feature" : `${count} features`}</p>
          {count > 0 && <nav aria-label="Feature sections">
            {groups.map(group => <a key={group.id} href={`#${group.id}`}>{group.title}</a>)}
          </nav>}
        </div>
        <div>
          {groups.map(({ id, title, features }) => (
            <section key={id} id={id} className={styles.group}>
              <h3>{title}</h3>
              <ul>
                {features.map(([name, description, tier]) => (
                  <li key={name}>
                    <h4>{name}</h4>
                    {tier === "both"
                      ? <span><Check size={15} aria-hidden />Both plans</span>
                      : <span className={styles.paid}><Crown size={15} aria-hidden />Premium</span>}
                    <p>{description}</p>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {!count && <div className={styles.empty}>
            <h3>No matching features</h3>
            <p>Try a different word or check both plans.</p>
            <button onClick={() => { setQuery(""); setFilter("all"); }}>Show all features</button>
          </div>}
          <a className={styles.textLink} href="#compare">Back to filters ↑</a>
        </div>
      </div>
    </section>
  );
}
