import type { Metadata, Viewport } from "next";
import { APP_NAME, APP_SHORT_NAME, APP_URL } from "@/lib/branding";
import { sharedOpenGraph } from "@/lib/public-metadata";
import { Geist, Geist_Mono } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "@/components/providers/theme-provider";
import { LogRocketProvider } from "@/components/providers/logrocket-provider";
import { ServiceWorkerProvider } from "@/components/providers/service-worker-provider";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";
import { VersionUpdateNotification } from "@/components/version/VersionUpdateNotification";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  preload: false,
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  title: APP_NAME,
  description: "Envelope budgeting made simple — you decide where your money goes.",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/brand/jarback-16.png", sizes: "16x16", type: "image/png" },
      { url: "/brand/jarback-32.png", sizes: "32x32", type: "image/png" },
      // Google asks for more than 48px to show an icon beside search results.
      { url: "/brand/jarback-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: { url: "/brand/jarback-180.png", sizes: "180x180", type: "image/png" },
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: APP_SHORT_NAME,
  },
  applicationName: APP_NAME,
  openGraph: sharedOpenGraph,
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f6f2" },
    { media: "(prefers-color-scheme: dark)", color: "#151e1a" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
        suppressHydrationWarning
      >
        <LogRocketProvider>
          <ThemeProvider>
            <ServiceWorkerProvider>
              {process.env.NEXT_PUBLIC_DEPLOYMENT_MODE === 'staging' && <div role="status" className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-950">{process.env.NEXT_PUBLIC_STAGING_GOOGLE_CHECK === '1' ? 'Testing site · Synthetic budget accounts and approved Google sign-in checks' : 'Testing site · Synthetic accounts only · External integrations and scheduled jobs are disabled'}</div>}
              {children}
              <Toaster />
              <InstallPrompt />
              <VersionUpdateNotification />
            </ServiceWorkerProvider>
          </ThemeProvider>
        </LogRocketProvider>
      </body>
    </html>
  );
}

