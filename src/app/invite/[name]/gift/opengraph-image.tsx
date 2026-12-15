import { CARD_SIZE, CARD_TYPE, previewCard } from "../../../previewCard";
import { citizenNamed } from "../../citizen";
import { INVITE_GIFT_CENTS, TAGLINE, invitationHeadline } from "../../invitation";

// The preview picture of an invitation that carries the law's gift. A name that is not a citizen's gets the site's own picture.
export const alt = "An invitation to Holo, with a gift to build with. The island and its monkeypod tree in the hour before sunset.";
export const size = CARD_SIZE;
export const contentType = CARD_TYPE;

export default async function Image({ params }: { params: Promise<{ name: string }> }) {
  const inviter = await citizenNamed((await params).name);
  if (!inviter) return previewCard({ headline: "Holo", line: TAGLINE, big: true });
  return previewCard({ headline: invitationHeadline(inviter, INVITE_GIFT_CENTS), line: TAGLINE });
}
