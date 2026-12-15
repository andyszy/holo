import type { Metadata } from "next";

import { citizenNamed } from "../../citizen";
import { INVITE_GIFT_CENTS, TAGLINE, invitationHeadline } from "../../invitation";
import InviteView from "../InviteView";

type Props = { params: Promise<{ name: string }> };

/**
 * An invitation that carries the law's gift: `/invite/<name>/gift#<code>`.
 * The same page as `/invite/<name>`, with the gift in its words and its
 * preview picture (opengraph-image.tsx beside this file). The amount comes
 * from the citizenship law, never from the link.
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const inviter = await citizenNamed((await params).name);
  const robots = { index: false, follow: false };
  if (!inviter) return { title: "Claim · Holo", robots };
  const headline = invitationHeadline(inviter, INVITE_GIFT_CENTS);
  const description = `${TAGLINE}, right in your browser.`;
  return {
    title: headline,
    description,
    openGraph: { type: "website", siteName: "Holo", title: headline, description, url: `/invite/${encodeURIComponent(inviter)}/gift` },
    twitter: { card: "summary_large_image", title: headline, description },
    robots,
  };
}

export default async function GiftInvitePage({ params }: Props) {
  const inviter = await citizenNamed((await params).name);
  return <InviteView inviter={inviter} gift={INVITE_GIFT_CENTS} />;
}
