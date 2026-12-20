/**
 * What a share link shows, for its page and its preview card. Server only.
 * Asks convex/share.ts `find`, which shows only what the world shows everyone.
 */
import { fetchQuery } from "convex/nextjs";
import { cache } from "react";

import { api } from "../../../convex/_generated/api";
import { convexSiteUrl } from "@/csp";
import type { ShareAnswer } from "@/hooks/share";

/** The answer, or null when the world could not be asked just now. Asked once per request, for the metadata and the page together. */
export const shareAnswer = cache(async (ref: string): Promise<ShareAnswer | null> => {
  if (!process.env.NEXT_PUBLIC_CONVEX_URL) return null;
  try {
    return await fetchQuery(api.share.find, { ref });
  } catch {
    return null;
  }
});

/** The thing's own picture as a data URL for the card, or null. Only Convex's own file address is fetched. */
export async function pictureData(url: string | null): Promise<string | null> {
  const site = convexSiteUrl();
  if (!site || !url?.startsWith("/api/v1/share-picture?")) return null;
  try {
    const res = await fetch(`${site}${url}`, { cache: "no-store" });
    if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("image/png")) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    return `data:image/png;base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}
