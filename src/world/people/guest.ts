import { nameHash } from "./palette";
import type { PersonRow } from "./People";

const ADJECTIVES = ["Bright", "Calm", "Curious", "Gentle", "Merry", "Quiet", "Sunny", "Wandering"] as const;
const ANIMALS = ["Aardvark", "Dolphin", "Gecko", "Heron", "Otter", "Plover", "Seal", "Turtle"] as const;

/** A fresh, short-lived public name; the random id also dresses the avatar. */
export function guestName(id: string): string {
  const hash = nameHash(id);
  return `Visitor · ${ADJECTIVES[hash % ADJECTIVES.length]} ${ANIMALS[(hash >>> 8) % ANIMALS.length]} ${((hash >>> 16) % 1296).toString(36).toUpperCase().padStart(2, "0")}`;
}

/** Give each other visit its own ephemeral figure, never this browser's own. */
export function guestRows(rows: readonly { publicId: string; position: PersonRow["position"]; heading: number; at: number }[], ownId?: string): PersonRow[] {
  return rows.filter((row) => row.publicId !== ownId).map((row) => ({
    citizen: `visitor:${row.publicId}`,
    name: guestName(row.publicId),
    appearance: row.publicId,
    visitor: true,
    position: row.position,
    heading: row.heading,
    at: row.at,
  }));
}
