import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { citizenNamed } from "../../../citizen";
import { TAGLINE, giftFromPath, invitationHeadline } from "../../../invitation";
import InviteView from "../../InviteView";

type Props = { params: Promise<{ name: string; usd: string }> };

/**
 * An invitation from the sovereign with a gift he named:
 * `/invite/<name>/gift/<usd>#<code>`. The same page as `/invite/<name>/gift`,
 * with the amount from the path. Only the sovereign's name takes an amount,
 * and only whole dollars up to the law's most; anything else is not found.
 */
async function read({ params }: Props): Promise<{ inviter: string | null; gift: number | null; usd: string }> {
  const { name, usd } = await params;
  const inviter = await citizenNamed(name);
  // A name that is not a citizen's (or a server that cannot say) gets the plain join page, as the other invitation pages do.
  if (inviter === null) return { inviter, gift: null, usd };
  const gift = giftFromPath(inviter, usd);
  if (gift === null) notFound();
  return { inviter, gift, usd };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { inviter, gift, usd } = await read(props);
  const robots = { index: false, follow: false };
  if (!inviter) return { title: "Claim · Holo", robots };
  const headline = invitationHeadline(inviter, gift);
  const description = `${TAGLINE}, right in your browser.`;
  return {
    title: headline,
    description,
    openGraph: { type: "website", siteName: "Holo", title: headline, description, url: `/invite/${encodeURIComponent(inviter)}/gift/${usd}` },
    twitter: { card: "summary_large_image", title: headline, description },
    robots,
  };
}

export default async function NamedGiftInvitePage(props: Props) {
  const { inviter, gift } = await read(props);
  return <InviteView inviter={inviter} gift={gift} />;
}
