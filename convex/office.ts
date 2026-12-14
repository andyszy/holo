/**
 * Whether the steward is in office on this deployment (LAWS/civil/steward.md).
 * It is when the sovereign has set ANTHROPIC_API_KEY, HOLO_STEWARD_MODEL,
 * HOLO_STEWARD_HELPER_MODEL and HOLO_CHARTER_SHA256, the hash is the charter's
 * (CHARTER.md byte for byte), and both models have a price. Until then
 * petitions wait on the docket and nothing errors.
 */
import { v } from "convex/values";

import { query } from "./_generated/server";
import { sha256Hex } from "./steward";
import { priceOf } from "./steward/prices";
import { CHARTER_TEXT } from "../src/law/library";

export const OFFICE_VARS = ["ANTHROPIC_API_KEY", "HOLO_STEWARD_MODEL", "HOLO_STEWARD_HELPER_MODEL", "HOLO_CHARTER_SHA256"] as const;

let charterHash: Promise<string> | null = null;

/** True when the steward can rule and answer on this deployment. Reads only the environment and the charter's text. */
export async function stewardInOffice(): Promise<boolean> {
  const env = process.env;
  if (!OFFICE_VARS.every((k) => (env[k] ?? "").trim().length > 0)) return false;
  if (!priceOf(env.HOLO_STEWARD_MODEL!.trim()) || !priceOf(env.HOLO_STEWARD_HELPER_MODEL!.trim())) return false;
  charterHash ??= sha256Hex(CHARTER_TEXT);
  return (await charterHash) === env.HOLO_CHARTER_SHA256!.trim().toLowerCase();
}

/** Whether the steward is in office, so the pages can say so. Anyone may read it. */
export const status = query({
  args: {},
  returns: v.object({ inOffice: v.boolean() }),
  handler: async () => ({ inOffice: await stewardInOffice() }),
});
