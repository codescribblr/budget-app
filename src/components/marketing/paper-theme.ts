import { Fraunces } from "next/font/google";

const accent = Fraunces({
  subsets: ["latin"],
  weight: "500",
  style: "italic",
  variable: "--font-accent",
});

// Setup shares the public colors and typography without loading the homepage.
export const paperTheme = `new-look-theme ${accent.variable} jarback-paper`;
