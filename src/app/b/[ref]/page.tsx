import type { Metadata } from "next";

import { loadNaturalLaw } from "@/law/load";
import { shareMeta } from "@/hooks/share";
import HoloView from "../../HoloView";
import { siteOrigin } from "../../site";
import { shareAnswer } from "../share";

type Props = { params: Promise<{ ref: string }> };

/**
 * A share link: holo.build/b/<seq> for a citizen's build, holo.build/b/sand-<id>
 * for a sand build (LAWS/natural/building.md, "Share links"). The page opens the
 * world standing in front of the thing, with a card saying what it is and who made
 * it. The preview picture is opengraph-image.tsx beside this file.
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { ref } = await params;
  const answer = await shareAnswer(ref);
  const { title, description } = shareMeta(answer ?? { status: "none" });
  const url = `/b/${encodeURIComponent(ref)}`;
  return {
    title: answer?.status === "standing" ? `${title} · Holo` : title,
    description,
    openGraph: { type: "website", siteName: "Holo", title, description, url },
    twitter: { card: "summary_large_image", title, description },
    // Gone, washed away or unknown: nothing here for a search engine to keep.
    ...(answer?.status === "standing" ? {} : { robots: { index: false, follow: false } }),
  };
}

export default async function SharePage({ params }: Props) {
  const { ref } = await params;
  const answer = await shareAnswer(ref);
  const law = loadNaturalLaw();
  return <HoloView key={ref} law={law} origin={siteOrigin()} shareRef={ref} share={answer ?? "unreachable"} />;
}
