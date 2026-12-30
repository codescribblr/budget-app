import {
  Banknote,
  Bitcoin,
  Car,
  ChartLine,
  CreditCard,
  Gem,
  House,
  Landmark,
  Package,
  Palette,
  PiggyBank,
  Umbrella,
  type LucideIcon,
} from "lucide-react";
import type { Account, NonCashAsset } from "@/lib/types";

/** Everything that can sit under Accounts. Loans have no type of their own. */
export type AccountIconType =
  | Account["account_type"]
  | NonCashAsset["asset_type"]
  | "card"
  | "loan";

export const accountIcons: Record<AccountIconType, LucideIcon> = {
  checking: Landmark,
  savings: PiggyBank,
  cash: Banknote,
  card: CreditCard,
  loan: Landmark,
  investment: ChartLine,
  real_estate: House,
  vehicle: Car,
  art: Palette,
  insurance: Umbrella,
  collectibles: Gem,
  cryptocurrency: Bitcoin,
  other: Package,
};

/** Decorative: the type or name is always written beside it. */
export function AccountTypeIcon({
  type,
  size,
}: {
  type: AccountIconType;
  size: number;
}) {
  const Icon = accountIcons[type] ?? Package;
  return <Icon size={size} aria-hidden="true" />;
}
