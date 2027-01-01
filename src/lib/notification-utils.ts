import { inBudget } from "./tab-budget";
import { interfaceRoute, isNotificationPath } from "./new-look";
/**
 * Utility functions for handling notification content
 */

/**
 * Strip HTML tags and get plain text
 * Works on both server and client side
 */
export function stripHtml(html: string): string {
  if (!html) return '';
  
  // Simple regex-based approach that works everywhere
  // Remove script and style tags and their content
  let text = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');
  text = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');
  
  // Replace HTML entities
  text = text.replace(/&nbsp;/g, ' ');
  text = text.replace(/&amp;/g, '&');
  text = text.replace(/&lt;/g, '<');
  text = text.replace(/&gt;/g, '>');
  text = text.replace(/&quot;/g, '"');
  text = text.replace(/&#39;/g, "'");
  
  // Preserve word boundaries between paragraphs, list items, and lines.
  text = text.replace(/<\/?(?:p|li|div|br|h[1-6]|blockquote)\b[^>]*>/gi, ' ');
  text = text.replace(/<[^>]+>/g, '');
  
  // Clean up whitespace
  text = text.replace(/\s+/g, ' ').trim();
  
  return text;
}

/**
 * Truncate text to a maximum length
 */
export function truncateText(text: string, maxLength: number = 100): string {
  if (!text) return '';
  if (text.length <= maxLength) return text;
  return text.substring(0, maxLength).trim() + '...';
}

/**
 * Get plain text preview from HTML content
 */
export function getNotificationPreview(html: string, maxLength: number = 100): string {
  const plainText = stripHtml(html);
  return truncateText(plainText, maxLength);
}

/** An alert opens in the budget it's about. Older alerts, and the ones the database makes, don't say so in their link. */
export const alertLink = ({ action_url, budget_account_id }: { action_url: string | null; budget_account_id: number | null }) =>
  action_url && budget_account_id ? inBudget(action_url, budget_account_id) : action_url ?? undefined;

/** Open the related task in the new look. Only links on this site get the alert's budget. */
export function notificationActionHref(
  { action_url, budget_account_id }: { action_url: string | null; budget_account_id: number | null },
  origin: string,
): string | undefined {
  if (!action_url || !/^(?:\/(?!\/)|https?:\/\/)/i.test(action_url) || /[\\\u0000-\u001f]/.test(action_url)) return;
  let url: URL;
  try {
    url = new URL(action_url, origin);
  } catch {
    return;
  }
  if (url.username || url.password) return;
  if (url.origin !== origin) return url.href;

  const path = url.pathname.replace(/\/$/, "") || "/";
  // Broadcasts link back to their own message. A double slash would become an external link.
  if (path.startsWith("//") || isNotificationPath(path) || (path.startsWith("/new/") && isNotificationPath(path.slice(4)))) return;
  if (budget_account_id) url.searchParams.set("budget", String(budget_account_id));
  const destination = new URL(interfaceRoute(path, "new", path), origin);
  for (const [key, value] of url.searchParams) {
    if (key !== "goal" || !destination.searchParams.has(key)) destination.searchParams.append(key, value);
  }
  return destination.pathname + destination.search + (destination.hash || url.hash);
}
