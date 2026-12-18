import type { Id } from "../../convex/_generated/dataModel";

/** A same-origin beacon avoids the cross-origin preflight that can outlive a closing tab. */
export function beaconLeaveHere(row: Id<"visitorsHere">): void {
  if (typeof navigator === "undefined" || typeof navigator.sendBeacon !== "function") return;
  try {
    if (!navigator.sendBeacon("/api/visitor-leave", JSON.stringify({ row }))) {
      console.warn("Visitor exit beacon could not be queued; trying the HTTP leave.");
    }
  } catch (error) {
    console.warn("Visitor exit beacon failed; trying the HTTP leave.", error);
  }
}
