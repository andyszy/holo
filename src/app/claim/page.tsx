import type { Metadata } from "next";

import { LAW } from "../../../convex/law";
import ClaimForm from "./ClaimForm";

const TITLE = "Become a citizen of Holo";
const DESCRIPTION = `Join with your phone number and build anywhere on the island. New citizens get $${LAW.civil.citizenship.welcomeGiftUsd} to build with while the welcome gifts last.`;

// What a shared link to this page shows. The picture is the island's own (app/opengraph-image.tsx).
export const metadata: Metadata = {
  title: "Claim · Holo",
  description: DESCRIPTION,
  robots: { index: false, follow: false },
  openGraph: { type: "website", siteName: "Holo", title: TITLE, description: DESCRIPTION, url: "/claim" },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
};

export default function ClaimPage() {
  return (
    <div className="holo-page">
      <ClaimForm />
    </div>
  );
}
