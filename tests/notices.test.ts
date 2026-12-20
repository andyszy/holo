/**
 * The notices' plain rules (src/app/ui/chrome/noticeRules.ts): what they say,
 * which chat posts raise one, how they stack, and where "Go" puts a person.
 */
import { describe, expect, it } from "vitest";

import type { ChatPost, WorldObject } from "@/net";
import {
  actionAriaLabel,
  actionLabel,
  addChat,
  buildStandPoint,
  chatText,
  firstLine,
  freshPosts,
  groupByBuild,
  landedText,
  MAX_NOTICES,
  type Notice,
  noticeLines,
  noticeMs,
  noticePage,
  noticesThatFit,
  objectBounds,
  PHONE_MAX_NOTICES,
  pushNotice,
  freshWaiting,
  giftText,
  ONCE_KEPT,
  readShown,
  siteNoticeText,
  siteStandPoint,
  standPoint,
  WAITING_TEXT,
  withoutGoneSites,
  withoutTakenDown,
  writeShown,
} from "@/app/ui/chrome/noticeRules";
import { standLink } from "@/hooks/review";

it("shows the reason on the refusal card and opens the public list, not a person's site", () => {
  const n: Notice = { id: 1, kind: "refusal", text: "Site claim refused by the monkeypod · Protected things: The ground within 26 meters of its trunk is kept clear." };
  expect(noticeLines(n)).toEqual({ lead: "Site claim refused by the monkeypod", rest: "Protected things: The ground within 26 meters of its trunk is kept clear." });
  expect(actionLabel(n)).toBe("Read");
  expect(noticePage(n)).toEqual({ kind: "refusals" });
});

const post = (id: string, by: string, text: string, takenDown: string | null = null): ChatPost =>
  ({ id, at: 0, by, text, takenDown, downAt: null, downBy: null }) as unknown as ChatPost;

type Placed = Pick<WorldObject, "position" | "mesh" | "rotation" | "scale" | "instances">;
const cube = (x: number, z: number, size = 2): Placed =>
  ({
    position: { x, y: 1, z },
    mesh: { triangles: 12, bytes: 0, min: [-size / 2, 0, -size / 2], max: [size / 2, size, size / 2], slots: ["a"], language: "js" },
    rotation: [0, 0, 0],
    scale: 1,
    instances: null,
  }) as unknown as Placed;

describe("firstLine", () => {
  it("takes the first line with text and tidies its spaces", () => {
    expect(firstLine("\n\n  hello   there \nsecond line")).toBe("hello there");
  });
  it("keeps a line of 80 characters whole", () => {
    const line = "a".repeat(80);
    expect(firstLine(line)).toBe(line);
  });
  it("cuts a long line at a word and ends it with an ellipsis", () => {
    const text = "The tide came in over the reef this morning and the whole beach was full of tiny silver fish jumping";
    const cut = firstLine(text);
    expect(cut.endsWith("…")).toBe(true);
    expect([...cut].length).toBeLessThanOrEqual(81);
    expect(text.startsWith(cut.slice(0, -1))).toBe(true);
    expect(cut.slice(0, -1)).not.toMatch(/\s$/);
  });
  it("cuts a long word in the middle when there is no space to cut at", () => {
    expect(firstLine("x".repeat(200))).toBe(`${"x".repeat(80)}…`);
  });
  it("counts characters, not UTF-16 units", () => {
    expect(firstLine("🌊".repeat(80))).toBe("🌊".repeat(80));
  });
});

describe("freshPosts", () => {
  const seen = new Set(["p1"]);
  it("leaves out posts already seen, posts taken down and your own", () => {
    const posts = [post("p1", "Ana", "old"), post("p2", "Ana", "new"), post("p3", "Me", "mine"), post("p4", "Bo", "gone", "spam")];
    expect(freshPosts(posts, seen, "Me").map((p) => p.id)).toEqual(["p2"]);
  });
  it("counts every new post for a visitor, who has no posts of their own", () => {
    expect(freshPosts([post("p2", "Ana", "a"), post("p3", "Me", "b")], seen, null).map((p) => p.id)).toEqual(["p2", "p3"]);
  });
});

describe("chat notices", () => {
  it("quote the author, the channel and the first line", () => {
    expect(chatText("general", 1, { by: "Ana", text: "Hello\nworld" })).toBe("Ana in #general: Hello");
  });
  it("collapse several posts into a count", () => {
    const list = addChat([], 1, "general", [post("a", "Ana", "1"), post("b", "Bo", "2"), post("c", "Ana", "3")]);
    expect(list).toHaveLength(1);
    expect(list[0]!.text).toBe("3 new posts in #general");
    expect(actionLabel(list[0]!)).toBe("Open");
    expect(actionAriaLabel(list[0]!)).toBe("Open #general");
  });
  it("fold a later post into the channel's notice still showing", () => {
    const one = addChat([], 1, "general", [post("a", "Ana", "hi")]);
    const two = addChat(one, 2, "general", [post("b", "Bo", "hey")]);
    expect(two).toEqual([{ id: 2, kind: "chat", channel: "general", count: 2, postId: null, text: "2 new posts in #general" }]);
  });
  it("leave when the one post they quote is taken down", () => {
    const list = addChat([], 1, "general", [post("a", "Ana", "hi")]);
    expect(withoutTakenDown(list, [post("a", "Ana", "", "spam")])).toEqual([]);
    expect(withoutTakenDown(list, [post("a", "Ana", "hi")])).toEqual(list);
  });
});

describe("noticeMs", () => {
  it("gives world notices ten seconds", () => {
    expect(noticeMs({ id: 1, kind: "site", siteId: "s", text: "A claim" })).toBe(10_000);
    expect(noticeMs({ id: 2, kind: "landed", objectIds: ["o"], text: "A bench has landed" })).toBe(10_000);
    expect(noticeMs({ id: 3, kind: "chat", channel: "general", count: 1, postId: "p", text: "Hello" })).toBe(10_000);
  });
  it("gives money and acts thirty seconds", () => {
    expect(noticeMs({ id: 4, kind: "waiting", key: "w", text: WAITING_TEXT })).toBe(30_000);
    expect(noticeMs({ id: 5, kind: "gift", key: "g", text: giftText("ana", 5_000_000) })).toBe(30_000);
    expect(noticeMs({ id: 6, kind: "act", key: "a", petition: 1, stepIn: false, text: "Act 1 is law." })).toBe(30_000);
  });
});

describe("the stack", () => {
  it("keeps at most four, and the oldest leave first", () => {
    let list: Notice[] = [];
    for (let id = 1; id <= 6; id++) list = pushNotice(list, { id, kind: "site", text: `s${id}`, siteId: `s${id}` });
    expect(list.map((n) => n.id)).toEqual([3, 4, 5, 6]);
    expect(list).toHaveLength(MAX_NOTICES);
  });
  it("shows at least one and at most four, by the room there is", () => {
    expect(noticesThatFit(30, 60)).toBe(1);
    expect(noticesThatFit(200, 96)).toBe(2);
    expect(noticesThatFit(2000, 60)).toBe(4);
  });
  it("shows a phone at most two, however tall its screen", () => {
    expect(noticesThatFit(2000, 124, PHONE_MAX_NOTICES)).toBe(2);
    expect(noticesThatFit(100, 124, PHONE_MAX_NOTICES)).toBe(1);
  });
});

describe("site notices", () => {
  const site = { title: "A bench", doneAbout: 10 * 60_000 };
  const claim: Notice = { id: 1, kind: "site", siteId: "s1", text: "A bench" };
  it("offer Go without opening the drawer", () => {
    expect(actionLabel(claim)).toBe("Go");
    expect(actionAriaLabel(claim)).toBe("Go to the site");
    expect(noticePage(claim)).toBeNull();
  });
  it("drop every gone claim and keep live claims and other notices in order", () => {
    const landed: Notice = { id: 2, kind: "landed", objectIds: ["o"], text: "A bench has landed" };
    const live: Notice = { ...claim, id: 3, siteId: "s2" };
    const list = [claim, landed, live, { ...claim, id: 4, siteId: "s3" }];
    const ids = new Set(["s2"]);
    const kept = withoutGoneSites(list, ids);
    expect(kept).toEqual([landed, live]);
    expect(withoutGoneSites(kept, ids)).toBe(kept);
  });
  it("name the agent by the name it gave, or call it an agent", () => {
    expect(siteNoticeText({ ...site, by: "andy", called: "Claude" }, 0)).toBe("andy's Claude claimed a site · A bench, about 10 min");
    expect(siteNoticeText({ ...site, by: "andy", called: null }, 0)).toBe("andy's agent claimed a site · A bench, about 10 min");
    expect(siteNoticeText({ ...site, by: "a visitor", called: "Claude" }, 0)).toBe("A visitor's Claude claimed a site · A bench, about 10 min");
    expect(siteNoticeText({ ...site, by: "a visitor", called: null }, 0)).toBe("A visitor's agent claimed a site · A bench, about 10 min");
  });
});

describe("landed notices", () => {
  it("offer Go to what landed", () => {
    const n: Notice = { id: 1, kind: "landed", objectIds: ["o"], text: landedText(["A bench"]) };
    expect(actionLabel(n)).toBe("Go");
    expect(actionAriaLabel(n)).toBe("Go to what landed");
  });
  it("name the first thing and put the whole count on a second line", () => {
    expect(landedText(["Lava Rock Cairn"])).toBe("Lava Rock Cairn has landed");
    const text = landedText(["Meridian · a container ship", "Crane", "Crane"]);
    expect(text).toBe("Meridian · a container ship has landed · One build, 3 things");
    expect(noticeLines({ id: 1, kind: "landed", objectIds: ["a", "b", "c"], text })).toEqual({
      lead: "Meridian · a container ship has landed",
      rest: "One build, 3 things",
    });
  });
  it("group the things one build landed, sand builds each alone", () => {
    const rows = [
      { id: "a", createdBy: "e1" },
      { id: "s", createdBy: null },
      { id: "b", createdBy: "e1" },
      { id: "c", createdBy: "e2" },
    ] as unknown as Pick<WorldObject, "id" | "createdBy">[];
    expect(groupByBuild(rows).map((g) => g.map((o) => o.id))).toEqual([["a", "b"], ["s"], ["c"]]);
  });
});

describe("siteStandPoint", () => {
  const site = { x: 10, z: -4, radius: 5 };
  it("stands two metres past the edge facing the centre", () => {
    const { stand, look } = siteStandPoint(site, () => 1)!;
    expect(Math.hypot(stand[0] - site.x, stand[1] - site.z)).toBeCloseTo(7);
    expect(look).toEqual([10, -4]);
  });
  it("picks the highest of the four sides", () => {
    for (const [x, z] of [[10, 3], [17, -4], [10, -11], [3, -4]]) {
      const spot = siteStandPoint(site, (a, b) => (a === x && b === z ? 2 : -1));
      expect(spot?.stand).toEqual([x, z]);
    }
  });
  it("gives nothing for a bad circle or ground height", () => {
    expect(siteStandPoint({ ...site, x: NaN }, () => 1)).toBeNull();
    expect(siteStandPoint({ ...site, radius: Infinity }, () => 1)).toBeNull();
    expect(siteStandPoint(site, () => NaN)).toBeNull();
  });
});

describe("buildStandPoint", () => {
  const flat = () => 1;
  it("keeps the same spot for one thing", () => {
    const o = cube(10, -4);
    expect(buildStandPoint([o], flat)).toEqual(standPoint(o, flat));
  });
  it("stands outside both boxes and faces the middle of their shared box", () => {
    const { stand, look } = buildStandPoint([cube(0, 0), cube(10, 6, 4)], flat)!;
    // The boxes together run from (-1, -1) to (12, 8).
    expect(look).toEqual([5.5, 3.5]);
    expect(stand[1]).toBeGreaterThan(8);
  });
  it("steps back until a wide build fits across a narrow view", () => {
    const things = [cube(0, 0), cube(12, 0)];
    const half = (21 * Math.PI) / 180;
    const { stand, look } = buildStandPoint(things, flat, half)!;
    // Corner to corner the build is about 14 m across, so all of it fits from 19.6 m away.
    const across = Math.hypot(14, 2) / 2;
    expect(Math.hypot(stand[0] - look[0], stand[1] - look[1])).toBeGreaterThanOrEqual(across / Math.sin(half) - 1e-9);
    // One thing keeps the spot it had.
    expect(buildStandPoint([cube(0, 0)], flat, half)).toEqual(standPoint(cube(0, 0), flat));
  });
  it("gives nothing when the whole build is gone", () => {
    expect(buildStandPoint([], flat)).toBeNull();
  });
});

describe("standPoint", () => {
  const flat = () => 1;
  it("stands where the build's own link stands, facing the middle of the thing", () => {
    const o = cube(10, -4);
    const spot = standPoint(o, flat)!;
    const link = standLink(objectBounds(o), [0, 0, 0], flat);
    expect(spot).toEqual({ stand: link.stand, look: link.look });
    expect(spot.look).toEqual([10, -4]);
    // 4.5 m beyond the edge of a 2 m cube, on the side its +z faces.
    expect(spot.stand[0]).toBeCloseTo(10);
    expect(spot.stand[1]).toBeCloseTo(-4 + 1 + 4.5);
  });
  it("takes the object's scale and turn into its box", () => {
    const o = { ...cube(0, 0), scale: 3, rotation: [0, Math.PI / 4, 0] } as unknown as Placed;
    const b = objectBounds(o);
    expect(b.max[1]).toBeCloseTo(1 + 6);
    expect(b.max[0]).toBeCloseTo(3 * Math.SQRT2);
  });
  it("stands beside a thing with no mesh by its position", () => {
    const o = { ...cube(5, 5), mesh: null } as unknown as Placed;
    expect(standPoint(o, flat)!.look).toEqual([5, 5]);
  });
  it("gives nothing for numbers that are not finite", () => {
    const o = { ...cube(0, 0), position: { x: NaN, y: 0, z: 0 } } as unknown as Placed;
    expect(standPoint(o, flat)).toBeNull();
  });
});

describe("once-only notices: a waiting plan and the gift a citizen arrived with", () => {
  it("say what happened in the law's words, and name Billing", () => {
    expect(WAITING_TEXT).toBe("A plan from your agent is waiting. Your balance is short.");
    expect(giftText("andy", 5_000_000)).toBe("andy gave you $5 to build with.");
    expect(giftText("andy", 2_500_000)).toBe("andy gave you $2.50 to build with.");
    const waiting: Notice = { id: 1, kind: "waiting", key: "w1", text: WAITING_TEXT };
    const gift: Notice = { id: 2, kind: "gift", key: "e1", text: giftText("andy", 5_000_000) };
    for (const n of [waiting, gift]) {
      expect(actionLabel(n)).toBe("Billing");
      expect(actionAriaLabel(n)).toBe("Open Billing");
    }
  });

  it("raise one notice for each plan that waits, never again for one already shown", () => {
    const plans = [
      { id: "a", state: "waiting" },
      { id: "b", state: "running" },
      { id: "c", state: "waiting" },
      { id: "d", state: "done" },
    ];
    expect(freshWaiting(plans, new Set()).map((p) => p.id)).toEqual(["a", "c"]);
    const shown = readShown(writeShown(new Set(["a"])));
    expect(freshWaiting(plans, shown).map((p) => p.id)).toEqual(["c"]);
  });

  it("remember what was shown across reloads, keeping only the newest, and survive a broken store", () => {
    expect(readShown(null)).toEqual(new Set());
    expect(readShown("not json")).toEqual(new Set());
    expect(readShown('{"a":1}')).toEqual(new Set());
    const many = new Set(Array.from({ length: ONCE_KEPT + 10 }, (_, i) => `id${i}`));
    const kept = readShown(writeShown(many));
    expect(kept.size).toBe(ONCE_KEPT);
    expect(kept.has(`id${ONCE_KEPT + 9}`)).toBe(true);
    expect(kept.has("id0")).toBe(false);
  });

  it("split into what happened and the detail for the card, reading as the whole text together", () => {
    const site: Notice = { id: 1, kind: "site", siteId: "s", text: siteNoticeText({ by: "mika", called: "Claude", title: "A bench by the tree", doneAbout: 25 * 60_000 }, 0) };
    expect(noticeLines(site)).toEqual({ lead: "mika's Claude claimed a site", rest: "A bench by the tree, about 25 min" });
    const chat: Notice = { id: 2, kind: "chat", channel: "general", count: 1, postId: "p", text: chatText("general", 1, { by: "ana", text: "Look: the tide is in" }) };
    expect(noticeLines(chat)).toEqual({ lead: "ana in #general", rest: "Look: the tide is in" });
    const many: Notice = { ...chat, count: 3, postId: null, text: chatText("general", 3, null) };
    expect(noticeLines(many)).toEqual({ lead: "3 new posts in #general", rest: null });
    const act: Notice = { id: 3, kind: "act", key: "k", petition: 4, stepIn: false, text: "Act 3 is law: ships may sail 60 m offshore." };
    expect(actionLabel(act)).toBe("Read");
    expect(actionAriaLabel(act)).toBe("Read the act");
    expect(noticeLines(act)).toEqual({ lead: "Act 3 is law", rest: "ships may sail 60 m offshore." });
    expect(noticeLines({ ...act, text: "Act 3 is law." })).toEqual({ lead: "Act 3 is law.", rest: null });
    expect(noticeLines({ id: 4, kind: "landed", objectIds: ["o"], text: landedText(["ana"]) })).toEqual({ lead: "ana has landed", rest: null });
    expect(noticeLines({ id: 5, kind: "waiting", key: "w", text: WAITING_TEXT })).toEqual({ lead: WAITING_TEXT, rest: null });
  });
});
