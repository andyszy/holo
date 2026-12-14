import { CARD_SIZE, CARD_TYPE, previewCard } from "./previewCard";
import { TAGLINE } from "./invite/invitation";

// The site's own preview picture, for https://holo.build and every page without one of its own.
export const alt = `Holo: ${TAGLINE}. The island and its monkeypod tree in the hour before sunset.`;
export const size = CARD_SIZE;
export const contentType = CARD_TYPE;

export default async function Image() {
  return previewCard({ headline: "Holo", line: TAGLINE, big: true });
}
