export type Kind = "checking" | "savings" | "credit_card";

export function canMatchAccount(source: Kind, target: Kind) {
  if (source === "credit_card") return target === "credit_card";
  return target === "checking" || target === "savings";
}
