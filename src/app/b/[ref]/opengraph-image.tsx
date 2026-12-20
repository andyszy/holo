import { shareCardCredit, shareHeadline, shareMeta } from "@/hooks/share";
import { CARD_SIZE, CARD_TYPE, previewCard } from "../../previewCard";
import { TAGLINE } from "../../invite/invitation";
import { pictureData, shareAnswer } from "../share";

// A share link's preview picture (LAWS/natural/building.md, "Share links"): the thing over the island,
// with its name and who made it. Anything gone, washed away or unknown gets the island and its words.
export const alt = "Something built in Holo, an island we all build together.";
export const size = CARD_SIZE;
export const contentType = CARD_TYPE;

/** Ten minutes: a takedown reaches the card within that (the copies other services keep are theirs). */
const SHARE_CARD_SECONDS = 600;

export default async function Image({ params }: { params: Promise<{ ref: string }> }) {
  const answer = await shareAnswer((await params).ref);
  if (!answer || answer.status === "none") return previewCard({ headline: "Holo", line: TAGLINE, big: true, maxAge: SHARE_CARD_SECONDS });
  if (answer.status !== "standing") return previewCard({ headline: shareMeta(answer).title, line: TAGLINE, maxAge: SHARE_CARD_SECONDS });
  const picture = await pictureData(answer.picture);
  return previewCard({
    headline: shareHeadline(answer),
    line: shareCardCredit(answer),
    ...(picture ? { picture } : {}),
    maxAge: SHARE_CARD_SECONDS,
  });
}
