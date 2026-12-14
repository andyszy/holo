/**
 * Whether a name in an invitation link belongs to a citizen. Server only.
 * Names are public (convex/citizens.ts `list`), so the invitation page and its
 * preview picture may show one; anything else gets the site's own words.
 */
import { fetchQuery } from "convex/nextjs";

import { api } from "../../../convex/_generated/api";
import { LAW } from "../../../convex/law";

/** The name exactly as its owner wrote it, or null when it is not a citizen's (or the server cannot say). */
export async function citizenNamed(raw: string): Promise<string | null> {
  let name: string;
  try {
    name = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (!new RegExp(LAW.civil.citizenship.namePattern).test(name)) return null;
  if (!process.env.NEXT_PUBLIC_CONVEX_URL) return null;
  try {
    const citizens = await fetchQuery(api.citizens.list, {});
    return citizens.some((c) => c.name === name) ? name : null;
  } catch {
    return null;
  }
}
