import type { Metadata } from "next";
import { APP_NAME } from "@/lib/branding";

export const metadata: Metadata = { title: `Send us a message | ${APP_NAME}` };
export { HelpContact as default } from "@/components/new-look/help/contact";
