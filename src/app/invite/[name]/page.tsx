import type { Metadata } from "next";

import { citizenNamed } from "../citizen";
import { TAGLINE, invitationHeadline } from "../invitation";
import InviteView from "./InviteView";

type Props = { params: Promise<{ name: string }> };

/**
 * An invitation: `/invite/<name>#<code>`. The name is the inviter's, shown only
 * when it is a citizen's; the code stays in the fragment and is read in the
 * browser. The preview picture is opengraph-image.tsx beside this file.
 * Invitations that carry a gift link to `/invite/<name>/gift` (gift/page.tsx);
 * this path keeps working for links sent before, and names no gift.
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const inviter = await citizenNamed((await params).name);
  const robots = { index: false, follow: false };
  if (!inviter) return { title: "Claim · Holo", robots };
  const headline = invitationHeadline(inviter, null);
  const description = `${TAGLINE}, right in your browser.`;
  return {
    title: headline,
    description,
    openGraph: { type: "website", siteName: "Holo", title: headline, description, url: `/invite/${encodeURIComponent(inviter)}` },
    twitter: { card: "summary_large_image", title: headline, description },
    robots,
  };
}

export default async function InvitePage({ params }: Props) {
  const inviter = await citizenNamed((await params).name);
  return <InviteView inviter={inviter} gift={null} />;
}
