/**
 * How large a citizen's construction site may be (LAWS/natural/building.md).
 * The server asks this hook when a site is claimed (convex/sites.ts), so the
 * rule lives where a bill can reach it: a change to the rule is a change to
 * the law's text and to this function, and nothing else.
 */
import type { BuildingLaw } from "../law/types";
import { lawKey } from "./plan";

/** The largest radius the law allows a citizen's site at this place, and the words and law a refusal cites. */
export interface SiteLimit {
  maxRadiusMeters: number;
  /** What a refusal says, without its citation. */
  words: string;
  /** The law the limit comes from, as a refusal cites it. */
  law: string;
}

/** The limit for a citizen's site centred at (x, z). Today it is the same everywhere. */
export function siteRadiusLimit(law: BuildingLaw, site: { x: number; z: number }): SiteLimit {
  void site;
  return {
    maxRadiusMeters: law.maxSiteRadiusMeters,
    words: `A site's radius is more than 0 and at most ${law.maxSiteRadiusMeters} m`,
    law: lawKey("max_site_radius_meters"),
  };
}
