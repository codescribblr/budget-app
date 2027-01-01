/** Only links sent with these alerts should follow the reader's preferred interface. */
export const NOTIFICATION_MARKER = "fromNotification";
export const isNotificationAction = (path: string) =>
  path === "/dashboard" || path === "/settings/subscription" || path === "/settings/automatic-imports" ||
  /^\/(accounts|recurring-transactions)(\/\d+)?$/.test(path);
