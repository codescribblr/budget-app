import type { Metadata } from "next";
import { SetupFlow } from "@/components/setup/setup-flow";
import { APP_NAME } from "@/lib/branding";

export const metadata: Metadata = { title: `Set up your budget | ${APP_NAME}` };
export default function SetupPage() { return <SetupFlow />; }
