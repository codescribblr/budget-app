import { notFound } from "next/navigation";
import { AdminLayout } from "@/components/layout/admin-layout";
import { isAdmin } from "@/lib/admin";

export const dynamic = "force-dynamic";

export default async function AdminLayoutWrapper({ children }: { children: React.ReactNode }) {
  if (!(await isAdmin())) notFound();
  return <AdminLayout>{children}</AdminLayout>;
}
