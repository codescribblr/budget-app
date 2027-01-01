import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { usePortalTheme } from "@/hooks/use-portal-theme";
import { AdminLayout } from "./admin-layout";

const route = vi.hoisted(() => ({ path: "/admin/users" }));
vi.mock("next/navigation", () => ({
  usePathname: () => route.path,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: vi.fn() }));

it("renders the real Admin selector in the sidebar and phone header before budgets load", () => {
  const html = renderToStaticMarkup(<AdminLayout><h1>Users</h1></AdminLayout>);
  const [sidebar, top] = html.split("</aside>");
  expect(sidebar).toMatch(/class="nl-brand"><button[^>]+aria-label="Admin\. Switch budget"/);
  expect(top).toMatch(/<header[^>]*>.*data-compact="phone"[^>]+aria-label="Admin\. Switch budget"/);
  expect(html.match(/aria-label="Admin\. Switch budget"/g)).toHaveLength(2);
  expect(html).toContain("<h1>Users</h1>");
  expect(html).not.toContain("Back to budget");
});

function MenuTheme() {
  return <div className={usePortalTheme()} />;
}

it.each(["/admin", "/admin/users", "/admin/settings", "/new", "/new/accounts"])(
  "uses the shared menu theme under %s", path => {
    route.path = path;
    expect(renderToStaticMarkup(<MenuTheme />)).toContain("new-look-theme");
  },
);

it.each(["/dashboard", "/administrator", "/newest"])("leaves %s alone", path => {
  route.path = path;
  expect(renderToStaticMarkup(<MenuTheme />)).not.toContain("new-look-theme");
});
