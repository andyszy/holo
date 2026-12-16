// @vitest-environment node
/**
 * A watch link shows where a visitor's agent is building and what it built.
 * It ends with the visitor key and grants none of the key's powers.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { internal } from "../convex/_generated/api";
import { newWatchCode, normalWatchCode, WATCH_ALPHABET, WATCH_LOOKUPS_PER_MINUTE, watchLink } from "../convex/watch";
import { llmsTxt } from "../src/app/about";
import { quickStart } from "../src/app/build/quickstart";
import { watchActions, watchCard, watchGoesOn } from "../src/app/ui/chrome/watchRules";
import { AGENT_NAME_HEADER } from "../src/hooks/agent";
import { groundHeight } from "../src/hooks/terrain";
import { type WatchAnswer, watchCodeFrom } from "../src/net/watch";
import { markChecked } from "./charter/vouch";
import { type World, world } from "./setup";

afterEach(() => vi.unstubAllEnvs());

const CODE = "k7mq3xh9p2";
const SITE = { x: 0, z: -60, radius: 2, title: "A sandcastle" };
const MOUND = `lathe("sand", [[0, 0], [0.6, 0], [0.5, 0.3], [0.3, 0.5], [0, 0.55]], { segments: 24 });`;

function sandPlan() {
  const { x, z } = SITE;
  return {
    calls: [
      { hook: "mesh.fromRecipe", id: "mound", language: "js", source: MOUND },
      { hook: "material.use", id: "s", starter: "wet-sand" },
      { hook: "object.place", name: "Sandcastle", mesh: "mound", materials: { sand: "s" }, position: [x, groundHeight(x, z), z] },
    ],
  };
}

function watch(t: World, code?: string) {
  return t.fetch("/api/v1/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
}

async function answer(t: World, code: string) {
  const res = await watch(t, code);
  expect(res.status).toBe(200);
  return (await res.json()) as WatchAnswer;
}

async function claim(t: World, key: string) {
  const res = await t.fetch("/api/v1/sites", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, [AGENT_NAME_HEADER]: "Claude", "content-type": "application/json" },
    body: JSON.stringify({ ...SITE, etaMinutes: 10 }),
  });
  expect(res.status, await res.text()).toBe(201);
}

describe("watch codes", () => {
  test("200 new codes are distinct and easy to read", () => {
    expect(WATCH_ALPHABET).not.toMatch(/[ilou]/);
    const codes = Array.from({ length: 200 }, () => newWatchCode());
    expect(new Set(codes).size).toBe(200);
    for (const code of codes) {
      expect(code).toHaveLength(10);
      for (const c of code) expect(WATCH_ALPHABET).toContain(c);
    }
  });

  test("a code can be typed as it sounds", () => {
    expect(normalWatchCode("K7MQ-3XH9 P2")).toBe(CODE);
    expect(normalWatchCode("ilo3456789")).toBe("1103456789");
  });

  test("bad letters and wrong lengths are refused", () => {
    expect(normalWatchCode(CODE.slice(1))).toBeNull();
    expect(normalWatchCode(`${CODE}0`)).toBeNull();
    expect(normalWatchCode("u7mq3xh9p2")).toBeNull();
    expect(normalWatchCode(CODE.padEnd(41, " "))).toBeNull();
  });

  test("links use the site's origin", () => {
    vi.stubEnv("HOLO_SITE_URL", undefined);
    expect(watchLink(CODE)).toBe(`https://holo.build/token/${CODE}`);
    vi.stubEnv("HOLO_SITE_URL", "http://localhost:4391/some/path");
    expect(watchLink(CODE)).toBe(`http://localhost:4391/token/${CODE}`);
  });
});

describe("watch links", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => vi.useRealTimers());

  test("a visitor gets a separate link and only hashes are kept", async () => {
    vi.stubEnv("HOLO_SITE_URL", undefined);
    const t = world();
    const res = await t.fetch("/api/v1/visitor", { method: "POST" });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { key: string; watch: string };
    expect(Object.keys(body).sort()).toEqual(["beyondSand", "expiresAt", "key", "note", "watch"]);
    expect(body.key.startsWith("holo_vk_")).toBe(true);
    expect(body.watch).toMatch(/^https:\/\/holo\.build\/token\/[0-9a-hjkmnp-tv-z]{10}$/);
    const code = body.watch.slice(-10);
    expect(body.key).not.toContain(code);
    const rows = await t.run((ctx) => ctx.db.query("visitorKeys").collect());
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(body.key);
    expect(JSON.stringify(rows)).not.toContain(code);
    expect(await answer(t, code)).toEqual({ status: "waiting", called: null });
  });

  test("unknown, malformed and expired codes all look alike", async () => {
    const t = world();
    expect(await answer(t, CODE)).toEqual({ status: "ended" });
    expect(await answer(t, "bad")).toEqual({ status: "ended" });
    const { code, expiresAt } = await t.mutation(internal.sand.issueVisitorKey, {});
    vi.setSystemTime(expiresAt + 1);
    expect(await answer(t, code)).toEqual({ status: "ended" });
  });

  test("a code is required", async () => {
    expect((await watch(world())).status).toBe(400);
  });

  test("the link waits until the agent claims a site", async () => {
    const t = world();
    const { key, code } = await t.mutation(internal.sand.issueVisitorKey, {});
    expect(await answer(t, code)).toEqual({ status: "waiting", called: null });
    await claim(t, key);
    expect(await answer(t, code)).toEqual({ status: "site", site: SITE, called: "Claude" });
  });

  test("the link shows the sandcastle once it lands", async () => {
    const t = world();
    const { key, code } = await t.mutation(internal.sand.issueVisitorKey, {});
    await claim(t, key);
    const { visitorKey } = (await t.query(internal.sand.resolveVisitor, { key }))!;
    const plan = sandPlan();
    await markChecked(t, plan, { visitorKey });
    const r = await t.action(internal.buildNode.run, { visitorKey, plan, mode: "commit" });
    expect(r.ok).toBe(true);
    const built = await answer(t, code);
    expect(JSON.stringify(built)).not.toContain("holo_vk_");
    expect(built.status).toBe("built");
    if (built.status === "built") {
      expect(built.called).toBe("Claude");
      const { name, position, mesh } = built.object;
      expect(name).toBe("Sandcastle");
      expect(position.x).toBeCloseTo(SITE.x);
      expect(position.y).toBeCloseTo(groundHeight(SITE.x, SITE.z));
      expect(position.z).toBeCloseTo(SITE.z);
      for (const bound of [mesh.min, mesh.max]) {
        expect(Array.isArray(bound)).toBe(true);
        expect(bound).toHaveLength(3);
      }
    }
  });

  test("too many lookups in a minute say when to retry", async () => {
    const t = world();
    const minute = Math.floor(Date.now() / 60_000);
    await t.run((ctx) => ctx.db.insert("watchMinutes", { minute, count: WATCH_LOOKUPS_PER_MINUTE }));
    const res = await watch(t, CODE);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
    expect(await res.json()).toMatchObject({ error: { code: "SLOW_DOWN" } });
  });

  test("a watch code cannot act as a key", async () => {
    const t = world();
    const { code } = await t.mutation(internal.sand.issueVisitorKey, {});
    const res = await t.fetch("/api/v1/person", { headers: { authorization: `Bearer ${code}` } });
    expect(res.status).toBe(401);
  });
});

describe("the watch page", () => {
  const waiting: WatchAnswer = { status: "waiting", called: null };
  const site: WatchAnswer = { status: "site", site: SITE, called: "Claude" };
  const built: WatchAnswer = {
    status: "built",
    called: "Claude",
    object: { name: "Sandcastle", position: { x: 0, y: 1, z: -60 }, rotation: [0, 0, 0], scale: 1, mesh: { min: [-1, 0, -1], max: [1, 1, 1] } },
  };
  const ended: WatchAnswer = { status: "ended" };

  test("the code comes from the token path", () => {
    expect(watchCodeFrom("/token/abc")).toBe("abc");
    expect(watchCodeFrom("/token/abc/")).toBe("abc");
    expect(watchCodeFrom("/")).toBeNull();
    expect(watchCodeFrom("/token/")).toBeNull();
  });

  test("the card says what the agent is doing", () => {
    for (const state of [waiting, site, built, ended, "unreachable"] as const) {
      const card = watchCard(state);
      expect(card?.lead).toBeTruthy();
      expect(card?.body).toBeTruthy();
    }
    expect(watchCard(site)?.body).toContain("Claude, your agent,");
    expect(watchCard(site)?.body).toContain(SITE.title);
    expect(watchCard(ended)?.lead).toBe("This link has ended");
  });

  test("the live card points visitors to their agent's link, never an ordinary join", () => {
    for (const state of [waiting, site, built]) {
      expect(watchCard(state)?.body).toContain("Your agent will send you a link to keep what it built and build anywhere");
      expect(watchCard(state, true)?.body).not.toContain("send you a link");
    }
    for (const phone of [false, true]) {
      for (const state of [waiting, site, built, ended, "unreachable"] as const) expect(watchActions(state, true, phone)).toEqual([]);
      for (const state of [waiting, site, built, "unreachable"] as const) expect(watchActions(state, false, phone)).toEqual([]);
    }
    expect(watchActions(ended, false, false)).toEqual(["build", "join"]);
    expect(watchActions(ended, false, true)).toEqual(["join", "build"]);
  });

  test("the page keeps asking until the build lands or the link ends", () => {
    for (const state of [waiting, site, "unreachable"] as const) expect(watchGoesOn(state)).toBe(true);
    for (const state of [built, ended, null]) expect(watchGoesOn(state)).toBe(false);
  });
});

test("the full guide starts with no key and ends the sand steps with a join link", () => {
  const guide = quickStart("https://holo.build");
  const start = "## If your person sent you here with no key";
  expect(guide).toContain(start);
  expect(guide.indexOf(start)).toBeLessThan(guide.indexOf("## Before you build"));
  expect(guide).toContain("If you cannot send POST requests");
  expect(guide).toContain("## Two doors");
  expect(guide).toContain("## Build a sandcastle with no account");
  for (const step of [
    "1. Get a visitor key",
    "2. Ask Holo to choose and claim a flat beach site",
    "3. If you got a `watch` link, send it to your person now",
    "4. Write the plan",
    "5. Download the pictures",
    "6. If it is refused",
    "7. Commit the same plan",
    "8. With the same visitor key, `POST /api/v1/visitor/join`",
  ]) expect(guide).toContain(`\n${step}`);
  const steps = guide.slice(guide.indexOf("## Build a sandcastle with no account"), guide.indexOf("## What sand allows"));
  expect(steps).toMatch(/"auto": true[\s\S]+409 NO_FREE_BEACH[\s\S]+3\. If you got a `watch` link[\s\S]+4\. Write the plan/);
  expect(steps).toContain("The `joined` reply comes once. Capture it without printing it.");
  expect(steps).toContain("Use `key` in place of the visitor key from now on.");
  expect(steps).toMatch(/7\. Commit the same plan.+Send your person https:\/\/holo\.build followed by the `link`/);
  expect(steps).toMatch(/### To pick the spot yourself[\s\S]+\/terrain[\s\S]+\/objects\?near=[\s\S]+\/sites/);
  expect(llmsTxt("https://holo.build")).toContain("https://holo.build/build");
});
