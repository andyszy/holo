/**
 * Share links (LAWS/natural/building.md, "Share links"): the words and
 * addresses of a build's share page, as pure functions shared by the server
 * (convex/share.ts), the share page and its preview card (src/app/b/).
 *
 * A citizen's build is `/b/<seq>`, its number in the record. A sand build is
 * `/b/sand-<id>`, the id of its row while it stands. A share link holds no
 * key and no code: it names something everyone can already see.
 */

import type { Motion } from "./motion";
import type { Instance } from "./plan";

/** What a share address names. */
export type ShareRef = { seq: number } | { sand: string };

const SAND = "sand-";

/** The ref in a `/b/<ref>` address, or null when it cannot name anything. */
export function parseShareRef(raw: string): ShareRef | null {
  let ref: string;
  try {
    ref = decodeURIComponent(raw).trim();
  } catch {
    return null;
  }
  if (/^[1-9][0-9]{0,11}$/.test(ref)) return { seq: Number(ref) };
  if (ref.startsWith(SAND) && /^[A-Za-z0-9]{10,64}$/.test(ref.slice(SAND.length))) return { sand: ref.slice(SAND.length) };
  return null;
}

/** The path for a citizen's build (its event's seq) or a sand build (its row id). */
export function sharePath(ref: ShareRef): string {
  return "seq" in ref ? `/b/${ref.seq}` : `/b/${SAND}${ref.sand}`;
}

/** Where a share page stands its visitor: the thing's placement, as the world reads it. */
export interface SharePlace {
  position: { x: number; y: number; z: number };
  rotation: number[];
  scale: number;
  instances?: Instance[];
  motion?: Motion;
  mesh: { min: number[]; max: number[] };
}

/** What a share link shows now. Nothing here is more than the world already shows everyone. */
export type ShareAnswer =
  | {
      status: "standing";
      sand: boolean;
      /** The thing's name; null for sand, whose name no one answers for (LAWS/civil/sand.md). */
      name: string | null;
      /** The citizen whose build it is; null for sand. */
      by: string | null;
      /** What its agent asked to be called ("Claude"), or null. */
      called: string | null;
      /** The model its agent named, on its word (LAWS/civil/agents.md), or null. */
      model: string | null;
      place: SharePlace;
      /** The thing's own picture on a clear background, or null when there is none. */
      picture: string | null;
    }
  /** Removed by its maker, or taken down: the spot it stood on, and nothing about it. */
  | { status: "gone"; sand: false; place: SharePlace }
  /** A sand build that washed away. */
  | { status: "washed"; sand: true }
  /** The link names nothing that is or was public. */
  | { status: "none" };

/** The site's tagline (src/app/invite/invitation.ts TAGLINE), as words in a sentence. */
const ISLAND = "an island we all build together";

/** The sand card's headline in place of a name: sand has no name anyone answers for. */
export const SAND_HEADLINE = "Built in sand on Holo’s beach";

/** "mika's Claude", "mika's agent", "A visitor's agent". */
function whose(a: { sand: boolean; by: string | null; called: string | null }): string {
  const agent = a.called ?? "agent";
  if (a.sand || !a.by) return `A visitor’s ${agent}`;
  return `${a.by}’s ${agent}`;
}

/** Who made it: "mika's Claude built it, with claude-opus-5-5." */
export function shareCredit(a: Extract<ShareAnswer, { status: "standing" }>): string {
  if (a.sand) return "A visitor’s agent built it in sand.";
  return `${whose(a)} built it${a.model ? `, with ${a.model}` : ""}.`;
}

/** The credit for a preview card, with the model on a line of its own so its name never breaks at a hyphen. */
export function shareCardCredit(a: Extract<ShareAnswer, { status: "standing" }>): string {
  return !a.sand && a.model ? `${whose(a)} built it,\nwith ${a.model}.` : shareCredit(a);
}

/** The share card's headline: the thing's name, or the sand line. */
export function shareHeadline(a: Extract<ShareAnswer, { status: "standing" }>): string {
  return a.sand || !a.name ? SAND_HEADLINE : a.name;
}

/** The words of the preview card: its title and its description. */
export function shareMeta(a: ShareAnswer): { title: string; description: string } {
  if (a.status === "standing") return { title: shareHeadline(a), description: `${shareCredit(a)} Holo is ${ISLAND}.` };
  if (a.status === "washed") return { title: "The sea took this one", description: `It was built in sand on Holo’s beach. Holo is ${ISLAND}.` };
  if (a.status === "gone") return { title: "This is no longer in Holo", description: `Holo is ${ISLAND}.` };
  return { title: "Holo", description: `Holo is ${ISLAND}.` };
}

/**
 * The line a person may post with the link, in their own voice. They change
 * it as they like before posting.
 */
export function shareText(a: { sand: boolean; name: string | null; called: string | null }, url: string, sandHours: number): string {
  const agent = a.called ?? "agent";
  if (a.sand) return `My agent built this in sand on Holo’s beach. It washes away in ${sandHours} hours: ${url}`;
  return `${a.name}, built by my ${agent} in Holo: ${url}`;
}
