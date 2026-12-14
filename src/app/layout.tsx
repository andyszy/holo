import type { Metadata, Viewport } from "next";
import { Hanken_Grotesk } from "next/font/google";
import "./globals.css";

// Self-hosted by next/font at build time; the CSS variable carries the real
// family name to canvas text (src/world/objects/text.ts) and the interface.
const hanken = Hanken_Grotesk({ subsets: ["latin"], variable: "--font-hanken", display: "swap" });

export const metadata: Metadata = {
  title: "Holo",
  description: "A shared world, built by its citizens.",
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
