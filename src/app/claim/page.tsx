import type { Metadata } from "next";

import ClaimForm from "./ClaimForm";

export const metadata: Metadata = { title: "Claim · Holo", robots: { index: false, follow: false } };

export default function ClaimPage() {
  return (
    <div className="holo-page">
      <ClaimForm />
    </div>
  );
}
