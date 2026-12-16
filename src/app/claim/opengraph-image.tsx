import { LAW } from "../../../convex/law";
import { CARD_SIZE, CARD_TYPE, previewCard } from "../previewCard";

// The preview picture for a shared link to /claim.
const LINE = `New citizens get $${LAW.civil.citizenship.welcomeGiftUsd} to build with while the welcome gifts last.`;
export const alt = `Become a citizen of Holo. ${LINE} The island and its monkeypod tree in the hour before sunset.`;
export const size = CARD_SIZE;
export const contentType = CARD_TYPE;

export default async function Image() {
  return previewCard({ headline: "Become a citizen", line: LINE });
}
