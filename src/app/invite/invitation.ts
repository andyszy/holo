/**
 * The words and the link of an invitation, as pure functions: the invite
 * panel copies them, the invitation page and its preview picture show them.
 *
 * The link is `<origin>/invite/<name>/gift#<code>` for an invitation that
 * carries the law's gift, `<origin>/invite/<name>/gift/<usd>#<code>` for one
 * from the sovereign with a gift he named, and `<origin>/invite/<name>#<code>`
 * for one that carries none (and for every link sent before gifts). The code
 * rides in the fragment, which a browser never sends to a server, so it never
 * lands in a log, a referrer or a preview bot's request.
 */

import { LAW } from "../../../convex/law";

/**
 * The building balance an invitation gives each person who joins on it, in
 * cents, from the citizenship law (`invite_gift_usd`), or null when the law
 * gives none.
 */
export const INVITE_GIFT_CENTS: number | null = LAW.civil.citizenship.inviteGiftUsd > 0 ? LAW.civil.citizenship.inviteGiftUsd * 100 : null;

/** The site's own second line, used under every invitation and on the site's card. */
export const TAGLINE = "An island we all build together";

/** "$5" for whole dollars, "$5.50" otherwise. */
export function giftAmount(cents: number): string {
  const whole = cents % 100 === 0;
  return "$" + (whole ? String(cents / 100) : (cents / 100).toFixed(2));
}

function hasGift(gift: number | null | undefined): gift is number {
  return typeof gift === "number" && Number.isFinite(gift) && gift > 0;
}

/**
 * The gift a `/gift/<usd>` path names, in cents: whole dollars from 1 to the
 * law's most, on the sovereign's name only. Null for anything else.
 */
export function giftFromPath(name: string, usd: string): number | null {
  const { foundingCitizenName, inviteGiftMaxUsd } = LAW.civil.citizenship;
  if (name !== foundingCitizenName || !/^[1-9][0-9]*$/.test(usd)) return null;
  const dollars = Number(usd);
  return dollars <= inviteGiftMaxUsd ? dollars * 100 : null;
}

/** The invitation's headline: "jason invited you to Holo", or what jason gave. */
export function invitationHeadline(name: string, gift?: number | null): string {
  return hasGift(gift) ? `${name} gave you ${giftAmount(gift)} to build in Holo` : `${name} invited you to Holo`;
}

/** The invitation link. The name is in the path, with `/gift` (and the amount when it is not the law's) when it carries one; the code is in the fragment only. */
export function invitationLink(origin: string, name: string, code: string, gift?: number | null): string {
  let path = `/invite/${encodeURIComponent(name)}`;
  if (hasGift(gift)) {
    path += "/gift";
    if (gift !== INVITE_GIFT_CENTS && gift % 100 === 0) path += `/${gift / 100}`;
  }
  return `${origin.replace(/\/+$/, "")}${path}#${encodeURIComponent(code.trim())}`;
}

/** The message to paste into a text or an email: one sentence, a blank line, the link. */
export function invitationMessage(origin: string, name: string, code: string, gift?: number | null): string {
  const sentence = hasGift(gift)
    ? `${name} gave you ${giftAmount(gift)} to build beautiful things in Holo, an island we all build together.`
    : `${name} invited you to Holo, an island we all build together.`;
  return `${sentence}\n\n${invitationLink(origin, name, code, gift)}`;
}

/** The code carried in a fragment such as `location.hash`, or null when there is none. */
export function codeFromFragment(hash: string): string | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  let code: string;
  try {
    code = decodeURIComponent(raw);
  } catch {
    return null;
  }
  code = code.trim();
  // A code is a short run of letters, digits and hyphens; anything else is not one.
  return /^[A-Za-z0-9-]{4,128}$/.test(code) ? code : null;
}
