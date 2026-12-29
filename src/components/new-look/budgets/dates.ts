const RESTORE_DAYS = 30;
export const day = (date: Date) => date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
/** The last day a deleted budget can come back. */
export const lastDay = (deletedAt: string) => new Date(new Date(deletedAt).getTime() + RESTORE_DAYS * 86_400_000);
