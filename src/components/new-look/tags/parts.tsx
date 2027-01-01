"use client";
import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { money } from "@/lib/new-look";

export const dollars = (cents: number) => money(cents / 100);
/** "14 transactions", kept on one line. */
export const count = (amount: number, one: string, many = `${one}s`) => `${amount.toLocaleString("en-US")}\u00a0${amount === 1 ? one : many}`;
/** "Travel, Dining and Gas" */
export const listOf = (names: string[]) => new Intl.ListFormat("en-US", { type: "conjunction" }).format(names);

/** Colors a new tag can have. In this order, neighbors stay apart for people who see color differently. A tag's name is always beside it. */
export const tagColors = [
  ["#2b9467", "Green"], ["#8a63c9", "Purple"], ["#c9692a", "Orange"], ["#2f7fc2", "Blue"],
  ["#a58420", "Gold"], ["#cf5584", "Pink"], ["#1196a8", "Teal"], ["#c44f4f", "Red"],
] as const;

/** A tag's color. Older tags can have any color, or none. */
export const TagDot = ({ color }: { color?: string | null }) => <span className="nl-tag-dot" style={color ? { background: color } : undefined} aria-hidden="true" />;
export const TagName = ({ tag }: { tag: { name: string; color?: string | null } }) => <span className="nl-tag-name"><TagDot color={tag.color} />{tag.name}</span>;

export const Back = ({ href = "/new/tags", children = "Tags" }: { href?: string; children?: ReactNode }) => (
  <Link className="nl-tags-back" href={href}><ArrowLeft size={16} aria-hidden="true" /> {children}</Link>
);

/** A bar with its amount beside it. `of` is the longest bar's amount. Money back has no length. */
export const Bar = ({ cents, of, color }: { cents: number; of: number; color?: string | null }) => (
  <span className="nl-tags-bar" aria-hidden="true"><span style={{ width: `${of > 0 ? Math.max(0, (cents / of) * 100) : 0}%`, background: color || undefined }} /></span>
);

/** A box that can be partly checked. */
export function CheckAll({ checked, some, onChange, children }: { checked: boolean; some: boolean; onChange: (checked: boolean) => void; children: ReactNode }) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (box.current) box.current.indeterminate = some && !checked; }, [some, checked]);
  return <label className="nl-tags-check"><input ref={box} type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /><span>{children}</span></label>;
}
