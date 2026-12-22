/**
 * The notices at the top of the screen: plain functions for what they say,
 * which chat posts raise one, how they stack, and where "Go" sets a
 * person down. No React here, so the tests can reach every rule.
 */
import type { Channel, ChatPost, Site, WorldObject } from "@/net";
import { type Vec3, worldBounds } from "@/hooks/plan";
import { standLink } from "@/hooks/review";
import { agentCaption } from "@/world/beings/label";
import { aboutMinutes } from "../kit";

export const NOTICE_SHORT_MS = 10_000;
export const NOTICE_LONG_MS = 30_000;
/** How long a notice takes to fade out at the end of its time; the CSS (`notice-out`) matches. */
export const NOTICE_FADE_MS = 150;
/** The most notices shown at once; a new one past this pushes the oldest out. */
export const MAX_NOTICES = 4;
/** A chat notice quotes this many characters of the post's first line at most. */
export const QUOTE_CHARACTERS = 80;

/** Every channel there is. A new channel added here (and on the server) gets notices too. */
export const CHANNELS: readonly Channel[] = ["general"];

export type Notice =
  | { id: number; kind: "refusal"; text: string }
  | { id: number; kind: "repair"; text: string; citizen: string }
  | { id: number; kind: "site"; text: string; siteId: string }
  | { id: number; kind: "landed"; text: string; objectIds: string[] }
  /** `postId` names the post a one-post notice quotes. */
  | { id: number; kind: "chat"; text: string; channel: Channel; count: number; postId: string | null }
  /** A plan from the citizen's agent waits for balance (LAWS/civil/agents.md). `key` is the waiting plan's id. */
  | { id: number; kind: "waiting"; text: string; key: string }
  /** The gift the citizen arrived with. `key` is the gift's event id. */
  | { id: number; kind: "gift"; text: string; key: string }
  /**
   * An act proclaimed while the page is open (LAWS/civil/bills.md). `key` is its `act.enacted` event,
   * `petition` the petition it carries out, and `stepIn` true when this page's code is older than the act's.
   */
  | { id: number; kind: "act"; text: string; key: string; petition: number; stepIn: boolean };

/** Give people longer to read about money or a new act. */
export function noticeMs(n: Notice): number {
  switch (n.kind) {
    case "refusal":
    case "site":
    case "landed":
    case "chat":
      return NOTICE_SHORT_MS;
    case "repair":
    case "waiting":
    case "gift":
    case "act":
      return NOTICE_LONG_MS;
  }
}

/** A site was claimed: "andy's Claude claimed a site · A bench, about 10 min", by the name its agent gave. */
export function siteNoticeText(s: Pick<Site, "by" | "called" | "title" | "doneAbout">, now: number): string {
  return `${agentCaption(s.by === "a visitor" ? null : s.by, s.called)} claimed a site · ${s.title}, ${aboutMinutes(s.doneAbout - now)}`;
}

/** A claim leaves with its site. */
export function withoutGoneSites(list: Notice[], liveSiteIds: ReadonlySet<string>): Notice[] {
  const kept = list.filter((n) => n.kind !== "site" || liveSiteIds.has(n.siteId));
  return kept.length === list.length ? list : kept;
}

/** The one notice for a plan waiting for balance. */
export const WAITING_TEXT = "A plan from your agent is waiting. Your balance is short.";

/** The one notice for the gift a new citizen arrived with: "ana gave you $5 to build with." */
export function giftText(from: string, micros: number): string {
  const dollars = micros / 1_000_000;
  const amount = Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
  return `${from} gave you ${amount} to build with.`;
}

/**
 * Notices that are shown once ever, in this browser: the ids already shown
 * are kept, so none comes back after a reload. Only the newest are kept.
 */
export const ONCE_KEY = "holo.noticesShown";
export const ONCE_KEPT = 200;

export function readShown(raw: string | null): Set<string> {
  try {
    const list = JSON.parse(raw ?? "[]") as unknown;
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function writeShown(shown: ReadonlySet<string>): string {
  // Explicit read receipts must neither displace nor be displaced by fading alerts.
  const receipts: string[] = [];
  const alerts: string[] = [];
  for (const id of shown) (id.startsWith("read:") ? receipts : alerts).push(id);
  return JSON.stringify([...alerts.slice(-ONCE_KEPT), ...receipts]);
}

/** Plans still waiting for balance that have not had their notice yet. */
export function freshWaiting<T extends { id: string; state: string }>(plans: readonly T[], shown: ReadonlySet<string>): T[] {
  return plans.filter((p) => p.state === "waiting" && !shown.has(p.id));
}

/**
 * A notice's words as its card shows them: what happened, then the detail on a
 * quieter second line. "mika's Claude claimed a site" over "A bench, about 10 min";
 * "Act 3 is law" over its sentence; "ana in #general" over the post. A notice
 * with no detail is all lead. Together they still read as `text`.
 */
export function noticeLines(n: Notice): { lead: string; rest: string | null } {
  const at = (sep: string, from = 0) => {
    const i = n.text.indexOf(sep, from);
    return i > 0 && i + sep.length < n.text.length ? { lead: n.text.slice(0, i), rest: n.text.slice(i + sep.length) } : { lead: n.text, rest: null };
  };
  switch (n.kind) {
    case "refusal":
    case "site":
      return at(" · ");
    case "landed":
      return at(" · ", n.text.lastIndexOf(" has landed"));
    case "act":
      return /^Act \d+ is law: /.test(n.text) ? at(": ") : { lead: n.text, rest: null };
    case "chat": {
      const head = ` in #${n.channel}: `;
      const i = n.text.indexOf(head);
      return i > 0 ? { lead: n.text.slice(0, i + head.length - 2), rest: n.text.slice(i + head.length) || null } : { lead: n.text, rest: null };
    }
    default:
      return { lead: n.text, rest: null };
  }
}

/** The notice's button, besides Dismiss. */
export function actionLabel(n: Notice): string {
  switch (n.kind) {
    case "refusal":
      return "Read";
    case "repair":
      return "Profile";
    case "site":
    case "landed":
      return "Go";
    case "chat":
      return "Open";
    case "waiting":
    case "gift":
      return "Billing";
    case "act":
      return "Read";
  }
}

export function actionAriaLabel(n: Notice): string {
  switch (n.kind) {
    case "refusal":
      return "Read recent refusals";
    case "repair":
      return "Read repair notices in Profile";
    case "site":
      return "Go to the site";
    case "landed":
      return "Go to what landed";
    case "chat":
      return `Open #${n.channel}`;
    case "waiting":
    case "gift":
      return "Open Billing";
    case "act":
      return "Read the act";
  }
}

/** A notice's second button, when it has one: an act whose code this page does not run yet offers a reload. */
export function secondLabel(n: Notice): string | null {
  return n.kind === "act" && n.stepIn ? "Step in again" : null;
}

/** The drawer page a notice opens, or null for "Go". */
export function noticePage(n: Notice): { kind: "channel"; channel: Channel } | { kind: "billing" } | { kind: "profile" } | { kind: "petition"; number: number } | { kind: "refusals" } | null {
  switch (n.kind) {
    case "refusal":
      return { kind: "refusals" };
    case "repair":
      return { kind: "profile" };
    case "chat":
      return { kind: "channel", channel: n.channel };
    case "waiting":
    case "gift":
      return { kind: "billing" };
    case "act":
      return { kind: "petition", number: n.petition };
    case "site":
    case "landed":
      return null;
  }
}

/** An act's notice quotes this many characters of its description at most: a law's first sentence runs longer than a chat line. */
export const ACT_CHARACTERS = 110;

/** An act's notice: "Act 3 is law: ships up to 120 m may sail 60 m offshore." The description's first line, cut to fit. */
export function actText(act: number, description: string): string {
  // The description's first sentence when it fits, so the notice ends where a thought does.
  const first = firstLine(description, ACT_CHARACTERS);
  const sentence = /^.+?[.!?](?=\s|$)/.exec(first.replace(/…$/, ""))?.[0];
  const line = sentence ?? first;
  if (!line) return `Act ${act} is law.`;
  return line.endsWith("…") ? `Act ${act} is law: ${line}` : `Act ${act} is law: ${line.replace(/[.!?;:,]+$/, "")}.`;
}

/**
 * Whether the page should offer "Step in again" for an act: only when it knows
 * the commit it was built from (`NEXT_PUBLIC_COMMIT`, unset in development)
 * and that commit is not the act's. A short commit id matches its full form.
 */
export function needsNewCode(buildCommit: string | undefined, actSha: string): boolean {
  const mine = (buildCommit ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{7,64}$/.test(mine)) return false;
  const act = actSha.trim().toLowerCase();
  return !(act.startsWith(mine) || mine.startsWith(act));
}

/**
 * The notices for acts just proclaimed: one per act not shown before in this
 * page (`shown` holds their event ids, and this adds to it).
 */
export function actNotices(acts: readonly { id: string; act: number; petition: number; sha: string; description: string }[], shown: Set<string>, buildCommit: string | undefined, nextId: () => number): Notice[] {
  const out: Notice[] = [];
  for (const a of acts) {
    if (shown.has(a.id)) continue;
    shown.add(a.id);
    out.push({ id: nextId(), kind: "act", key: a.id, petition: a.petition, text: actText(a.act, a.description), stepIn: needsNewCode(buildCommit, a.sha) });
  }
  return out;
}

/** Add a notice as the newest; past `max`, the oldest leave. The list runs oldest first. */
export function pushNotice(list: readonly Notice[], notice: Notice, max = MAX_NOTICES): Notice[] {
  const next = [...list, notice];
  return next.length > max ? next.slice(next.length - max) : next;
}

/** The first line of a post with any text, its spaces tidied, cut at a word to about `max` characters. */
export function firstLine(text: string, max = QUOTE_CHARACTERS): string {
  const line = (text.split("\n").find((l) => l.trim() !== "") ?? "").replace(/\s+/g, " ").trim();
  const chars = [...line];
  if (chars.length <= max) return line;
  const cut = chars.slice(0, max).join("");
  const space = cut.lastIndexOf(" ");
  // Cut at the last space unless that loses more than a quarter of the line.
  return `${(space > max * 0.75 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?-]+$/, "")}…`;
}

/**
 * The posts in a channel's update that should raise a notice: not seen before,
 * not taken down, and not written by `myName` (citizen names are unique and
 * never change, and a post keeps its author's name).
 */
export function freshPosts(posts: readonly ChatPost[], seen: ReadonlySet<string>, myName: string | null): ChatPost[] {
  return posts.filter((p) => !seen.has(p.id) && p.takenDown === null && (myName === null || p.by !== myName));
}

/** A chat notice's words: the author and the post's first line, or a count when there are several. */
export function chatText(channel: Channel, count: number, first: { by: string; text: string } | null): string {
  if (count === 1 && first) {
    const line = firstLine(first.text);
    return line ? `${first.by} in #${channel}: ${line}` : `${first.by} posted in #${channel}`;
  }
  return `${count} new posts in #${channel}`;
}

/**
 * A chat notice for `posts` (oldest first) arriving in `channel`. A notice for
 * the same channel still showing is folded in: the counts add up and the old
 * one leaves.
 */
export function addChat(list: readonly Notice[], id: number, channel: Channel, posts: readonly ChatPost[]): Notice[] {
  if (posts.length === 0) return [...list];
  const before = list.find((n): n is Extract<Notice, { kind: "chat" }> => n.kind === "chat" && n.channel === channel);
  const count = (before?.count ?? 0) + posts.length;
  const notice: Notice = { id, kind: "chat", channel, count, postId: count === 1 ? posts[0]!.id : null, text: chatText(channel, count, posts[0]!) };
  return pushNotice(
    list.filter((n) => n !== before),
    notice,
  );
}

/** Drop a one-post notice whose post has since been taken down. */
export function withoutTakenDown(list: readonly Notice[], posts: readonly ChatPost[]): Notice[] {
  const down = new Set(posts.filter((p) => p.takenDown !== null).map((p) => p.id as string));
  return list.filter((n) => !(n.kind === "chat" && n.postId !== null && down.has(n.postId)));
}

/** The first name, with the size of the build underneath. */
export function landedText(names: readonly string[]): string {
  const lead = `${names[0]} has landed`;
  return names.length > 1 ? `${lead} · One build, ${names.length} things` : lead;
}

/**
 * Newly seen things grouped by the build that made them (one event can land
 * several objects), in the order they came. Sand has no event, so each sand
 * build is its own group.
 */
export function groupByBuild<T extends Pick<WorldObject, "id" | "createdBy">>(objects: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const o of objects) {
    const key = o.createdBy ?? o.id;
    const g = groups.get(key);
    if (g) g.push(o);
    else groups.set(key, [o]);
  }
  return [...groups.values()];
}

type Placed = Pick<WorldObject, "position" | "mesh" | "rotation" | "scale" | "instances">;

/** An object's box in the world: its mesh's box under its placement, or its position alone when it has no mesh. */
export function objectBounds(o: Placed): { min: Vec3; max: Vec3 } {
  const position: Vec3 = [o.position.x, o.position.y, o.position.z];
  if (!o.mesh) return { min: position, max: position };
  return worldBounds(o.mesh.min as Vec3, o.mesh.max as Vec3, {
    position,
    rotation: o.rotation as Vec3,
    scale: o.scale,
    ...(Array.isArray(o.instances) && o.instances.length > 0 ? { instances: o.instances } : {}),
  });
}

/** Stand two metres past the edge, on the highest side of the site. */
export function siteStandPoint(
  { x, z, radius }: Pick<Site, "x" | "z" | "radius">,
  groundAt: (x: number, z: number) => number,
): { stand: [number, number]; look: [number, number] } | null {
  if (![x, z, radius].every(Number.isFinite)) return null;
  const d = radius + 2;
  const sides: [number, number][] = [[x, z + d], [x + d, z], [x, z - d], [x - d, z]];
  let stand: [number, number] | null = null;
  let highest = -Infinity;
  for (const side of sides) {
    if (!side.every(Number.isFinite)) return null;
    const height = groundAt(...side);
    if (!Number.isFinite(height)) return null;
    if (height > highest) {
      highest = height;
      stand = side;
    }
  }
  return stand ? { stand, look: [x, z] } : null;
}

/**
 * Where "Go" sets a person down for an object, and the point they face:
 * the same spot as the link a build returns (src/hooks/review.ts standLink).
 * Null when the object's numbers are not finite.
 */
export function standPoint(o: Placed, groundAt: (x: number, z: number) => number): { stand: [number, number]; look: [number, number] } | null {
  return buildStandPoint([o], groundAt);
}

/** Go never steps back from a build farther than this (metres from its middle). */
const STAND_BACK_MOST = 40;

/**
 * Face the whole build from the side the first remaining thing faces. With
 * several things, stand back far enough that all of them fit across a view
 * `halfView` radians either side of its middle.
 */
export function buildStandPoint(
  objects: readonly Placed[],
  groundAt: (x: number, z: number) => number,
  halfView = 0,
): { stand: [number, number]; look: [number, number] } | null {
  const first = objects[0];
  if (!first) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const o of objects) {
    const box = objectBounds(o);
    if (![...box.min, ...box.max].every(Number.isFinite)) return null;
    for (const axis of [0, 1, 2] as const) {
      min[axis] = Math.min(min[axis], box.min[axis]);
      max[axis] = Math.max(max[axis], box.max[axis]);
    }
  }
  const { stand, look } = standLink({ min, max }, first.rotation as Vec3, groundAt);
  if (![...stand, ...look].every(Number.isFinite)) return null;
  // Step straight back from that spot until the build fits, as far as dry ground goes.
  const near = Math.hypot(stand[0] - look[0], stand[1] - look[1]);
  const across = Math.hypot(max[0] - min[0], max[2] - min[2]) / 2;
  const fits = objects.length > 1 && halfView > 0 ? across / Math.sin(Math.min(halfView, Math.PI / 2)) : 0;
  for (let d = Math.min(fits, STAND_BACK_MOST); d > near; d -= 1) {
    const at: [number, number] = [look[0] + ((stand[0] - look[0]) * d) / near, look[1] + ((stand[1] - look[1]) * d) / near];
    if (groundAt(...at) > 0.05) return { stand: at, look };
  }
  return { stand, look };
}

/** A phone shows at most this many notice cards at once: more would cover half its screen. */
export const PHONE_MAX_NOTICES = 2;

/**
 * How many notices fit between `top` and the chrome at the bottom (or the
 * phone's drawer sheet), from a height per notice: at least one, at most
 * `most`. The rest wait their turn: the hook keeps up to MAX_NOTICES, and an
 * older one shows again when a newer one leaves.
 */
export function noticesThatFit(available: number, perNotice: number, most = MAX_NOTICES): number {
  return Math.max(1, Math.min(most, MAX_NOTICES, Math.floor(available / perNotice)));
}
