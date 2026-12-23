import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { headers } from "next/headers";
import { AppProviders } from "@/components/providers/app-providers";
import { DEFAULT_THEME_MODE, DEFAULT_THEME_PREFERENCE, SITE_THEME_BOOTSTRAP_SCRIPT, TAB_THEME_BOOTSTRAP_SCRIPT, getThemeOption } from "@/lib/themes";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  description: "Restaurant billing and management",
  manifest: "/manifest.json",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  icons: {
    icon: [{ url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" }],
    apple: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: getThemeOption(DEFAULT_THEME_PREFERENCE).swatches.background,
  // Lets the bottom nav / sheets sit inside the notch + home-indicator safe areas.
  viewportFit: "cover",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Nonce-bearing HTML must be rendered per request, not prerendered or shared
  // through a cache. Next reads the request CSP for its own bootstrap scripts.
  const nonce = (await headers()).get("x-csp-nonce") ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning className={`${DEFAULT_THEME_MODE} ${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <head>
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: `${TAB_THEME_BOOTSTRAP_SCRIPT}${SITE_THEME_BOOTSTRAP_SCRIPT}` }}
        />
      </head>
      <body className="min-h-full flex flex-col">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
