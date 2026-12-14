import type { Metadata, Viewport } from "next";
import { Hanken_Grotesk } from "next/font/google";
import "./globals.css";
import { TAGLINE } from "./invite/invitation";
import { siteOrigin } from "./site";

// Self-hosted by next/font at build time; the CSS variable carries the real
// family name to canvas text (src/world/objects/text.ts) and the interface.
const hanken = Hanken_Grotesk({ subsets: ["latin"], variable: "--font-hanken", display: "swap" });

const DESCRIPTION = `${TAGLINE}, right in your browser.`;

// The preview picture comes from opengraph-image.tsx and twitter-image.tsx beside this file.
// Search engines stay out until the sovereign opens the doors (robots.ts), and a page one reads anyway is not indexed.
export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin()),
  title: "Holo",
  description: DESCRIPTION,
  openGraph: { type: "website", siteName: "Holo", title: "Holo", description: DESCRIPTION, url: "/" },
  twitter: { card: "summary_large_image", title: "Holo", description: DESCRIPTION },
  robots: { index: false, follow: false },
};

// The world fills the whole screen, under a phone's notch and home bar, and the
// page itself never zooms: a pinch or double tap belongs to the world.
export const viewport: Viewport = {
  themeColor: "#000000",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={hanken.variable}>
      <body>{children}</body>
    </html>
  );
}
