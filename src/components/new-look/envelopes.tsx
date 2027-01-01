"use client";
import { useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { envelopeReviewHref, envelopeReviewTarget, type EnvelopeTab } from "@/lib/envelope-navigation";
import type { Category } from "@/lib/types";
import { ordinaryEnvelopes } from "@/lib/new-look";
import { useBudget } from "./budget-context";
import { EnvelopeMoneyDialog } from "./envelope-money-dialog";
export { EnvelopeMoney } from "./envelope-row";

export function EnvelopeReviewPopup({ path }: { path: "/new" | "/new/budget" }) {
  const { data } = useBudget();
  const router = useRouter();
  const params = useSearchParams();
  const { categoryId: selected, tab } = envelopeReviewTarget(params);
  const remembered = useRef<Category | undefined>(undefined);
  if (!data || !selected) {
    remembered.current = undefined;
    return null;
  }
  const envelopes = ordinaryEnvelopes(data.categories);
  const currentCategory = envelopes.find((c) => c.id === selected);
  if (currentCategory) remembered.current = currentCategory;
  if (remembered.current?.id !== selected) remembered.current = undefined;
  const category =
    currentCategory ??
    (remembered.current
      ? { ...remembered.current, recordMissing: true }
      : undefined);
  if (!category) return null;
  function navigate(id: number | null, nextTab: EnvelopeTab) {
    router.replace(envelopeReviewHref(id, nextTab, params.toString(), path), { scroll: false });
  }
  return (
    <EnvelopeEditor
      key={`${data.identity.activeAccountId}:${category.id}`}
      category={category}
      mode={tab}
      onTabChange={nextTab => navigate(category.id, nextTab)}
      onClose={() => navigate(null, tab)}
    />
  );
}

export function EnvelopeEditor({
  category,
  mode,
  onTabChange,
  onClose,
}: {
  category: Category;
  mode: EnvelopeTab;
  onTabChange: (tab: EnvelopeTab) => void;
  onClose: () => void;
}) {
  return (
    <EnvelopeMoneyDialog
      categoryId={category.id}
      initialTab={mode}
      onTabChange={onTabChange}
      onClose={onClose}
    />
  );
}
