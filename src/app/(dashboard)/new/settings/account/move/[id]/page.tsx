import { notFound } from "next/navigation";
import { MovedAccounts } from "@/components/new-look/budgets/move/moved";

export default async function MovedPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) notFound();
  return <MovedAccounts id={id} />;
}
