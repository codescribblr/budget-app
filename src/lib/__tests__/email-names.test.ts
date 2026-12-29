import { expect, it } from "vitest";
import { renderEmailTemplate } from "../email-utils";

const typed = '<a href="https://bad.test">Sign in again</a> & {{ .Email }}';
const shown = "&lt;a href=&quot;https://bad.test&quot;&gt;Sign in again&lt;/a&gt; &amp; {{ .Email }}";

it("shows a name somebody typed as text, in an invitation", () => {
  const html = renderEmailTemplate("invitation", { Email: "sam@example.test", InvitationURL: "https://app.test/invite/a?b=1&c=2", LogoURL: "", AccountName: typed, InviterName: typed, RoleHTML: "<strong>Editor</strong>" });
  expect(html).not.toContain("https://bad.test\"");
  expect(html.split(shown)).toHaveLength(3);
  expect(html).toContain("<strong>Editor</strong>");
  expect(html).toContain('href="https://app.test/invite/a?b=1&amp;c=2"');
  expect(html.replaceAll(shown, "")).not.toContain("{{");
});

it.each(["notification-generic", "recurring-transaction-upcoming", "recurring-transaction-insufficient-funds"])("shows a budget's name as text in %s", (name) => {
  const html = renderEmailTemplate(`notifications/${name}`, { Title: `${typed}: Low balance`, Message: "", MessageHTML: "<p>Made by the app</p>", ActionURL: "https://app.test/new?a=1&budget=2", ActionLabel: "Open", UnsubscribeURL: "https://app.test", LogoURL: "" });
  expect(html).toContain(`${shown}: Low balance`);
  expect(html).not.toContain('<a href="https://bad.test"');
  expect(html).toContain("<p>Made by the app</p>");
});
