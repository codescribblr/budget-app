import { notFound } from "next/navigation";
import { SampleReport } from "./sample-report";
import "@/components/new-look/new-look.css";
import "@/components/new-look/assistant/assistant.css";

export default function Preview() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <SampleReport />;
}
