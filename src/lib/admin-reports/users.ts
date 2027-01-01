export const directoryFilters = {
  all: "All users",
  subscribed: "Active Stripe Premium",
  trial: "Premium trials",
  delinquent: "Past due or unpaid",
  ending: "Ending subscriptions",
  unverified: "Unverified email",
} as const;

export type DirectoryFilter = keyof typeof directoryFilters;

export interface AdminUserListItem {
  id: string;
  email: string | null;
  createdAt: string;
  verified: boolean;
  lastSignInAt: string | null;
  isAdmin: boolean;
  wizardCompleted: boolean;
  isPremium: boolean;
  isTrialing: boolean;
  subscribed: boolean;
  delinquent: boolean;
  cancelAtPeriodEnd: boolean;
  subscriptionStatus: string | null;
  trialEnd: string | null;
  subscriptionEnd: string | null;
}

export function personalPlan(user: AdminUserListItem) {
  if (user.delinquent) return user.subscriptionStatus === "unpaid" ? "Unpaid" : "Past due";
  if (user.isTrialing) return "Premium trial";
  if (user.subscribed) return user.cancelAtPeriodEnd ? "Premium ending" : "Premium";
  if (user.isPremium) return "Premium grant";
  if (user.subscriptionStatus === "canceled") return "Canceled";
  if (user.subscriptionStatus === "incomplete") return "Incomplete";
  if (user.subscriptionStatus === "incomplete_expired") return "Expired";
  return "Free";
}
