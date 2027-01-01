import type { Metadata } from "next";
import { APP_NAME } from "@/lib/branding";

export const metadata: Metadata = { title: `Help | ${APP_NAME}` };
export { HelpHome as default } from "@/components/new-look/help/home";
