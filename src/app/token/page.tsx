import type { Metadata } from "next";

import { loadNaturalLaw } from "@/law/load";
import HoloView from "../HoloView";
import { siteOrigin } from "../site";

/**
 * A watch link, holo.build/token/<code> (convex/watch.ts). next.config.ts
 * rewrites every /token/<code> here, so this page is built once like the
 * front page and never sees the code: the browser reads it from the address,
 * takes it out of the address bar and asks what it shows.
 */
// A link made for one person: search engines leave it alone (robots.ts keeps crawlers off /token/ too).
export const metadata: Metadata = { title: "Holo", robots: { index: false, follow: false } };

export default function Token() {
  const law = loadNaturalLaw();
  return <HoloView law={law} origin={siteOrigin()} watch />;
}
