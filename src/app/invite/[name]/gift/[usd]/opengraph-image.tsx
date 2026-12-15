// The preview picture of an invitation from the sovereign with a gift he named. Anything else gets the site's own picture.
import { CARD_SIZE, CARD_TYPE, previewCard } from "../../../../previewCard";
import { citizenNamed } from "../../../citizen";
import { TAGLINE, giftFromPath, invitationHeadline } from "../../../invitation";

export const alt = "An invitation to Holo, with a gift to build with. The island and its monkeypod tree in the hour before sunset.";
export const size = CARD_SIZE;
export const contentType = CARD_TYPE;

export default async function Image({ params }: { params: Promise<{ name: string; usd: string }> }) {
  const { name, usd } = await params;
  const inviter = await citizenNamed(name);
  const gift = inviter === null ? null : giftFromPath(inviter, usd);
  if (inviter === null || gift === null) return previewCard({ headline: "Holo", line: TAGLINE, big: true });
  return previewCard({ headline: invitationHeadline(inviter, gift), line: TAGLINE });
}
