import { PrivateReport } from "@/components/new-look/assistant/report";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <PrivateReport key={id} id={id} />;
}
