/**
 * A visitor's page: the visitor key "Build something" puts in the copied line,
 * kept for this page only and reused while it lasts, and the reporter that
 * tells that key's agent where the visitor stands, under the citizens' send
 * rules (src/world/people/sendRule.ts).
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { buildPrompt, maskKey } from "@/app/ui/chrome/buildPrompt";
import { forgetPageVisitorKey, heldVisitorKey, pageVisitorKey } from "@/net/visitorKey";
import { RESTING_INTERVAL_MS } from "@/world/people/rates";
import { createVisitorReporter } from "@/world/people/visitorReport";

const VK = "holo_vk_0123456789abcdefWXYZ";

describe("the visitor's line", () => {
  test("carries the page's visitor key, whole when copied and masked on screen", () => {
    expect(buildPrompt("holo.build", VK, "visitor")).toContain(
      `Read holo.build/build. My visitor key is ${VK}. Let's build something in sand based on what you know about me.`,
    );
    expect(maskKey(VK)).toBe("holo_vk_••••WXYZ");
    expect(buildPrompt("holo.build", maskKey(VK), "visitor")).not.toContain("0123456789abcdef");
  });

  test("without a key it stays in sand; a citizen's key still asks for a full build", () => {
    expect(buildPrompt("holo.build", null)).toContain("Read holo.build/build. Let's build something in sand based on what you know about me.");
    expect(buildPrompt("holo.build", null)).toContain("not carve a walkable cave");
    expect(buildPrompt("holo.build", "holo_ak_x")).toContain("Read holo.build/build/full. My Holo key is holo_ak_x. Let's build something based on what you know about me.");
  });
});

describe("the page's visitor key", () => {
  let now = 1_000_000;
  const fetchMock = vi.fn();
  beforeEach(() => {
    now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    forgetPageVisitorKey();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const minted = (key: string, expiresAt: number) => new Response(JSON.stringify({ key, expiresAt }), { status: 201 });

  test("is minted through POST /api/v1/visitor, the agents' own door and its limits, once", async () => {
    fetchMock.mockResolvedValueOnce(minted(VK, now + 3_600_000));
    const [a, b] = await Promise.all([pageVisitorKey(), pageVisitorKey()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/v1/visitor");
    expect((fetchMock.mock.calls[0]![1] as RequestInit).method).toBe("POST");
    expect(a).toEqual({ ok: true, key: VK, expiresAt: now + 3_600_000 });
    expect(b).toEqual(a);
  });

  test("opening the dialog again within the key's lifetime reuses it and mints nothing", async () => {
    fetchMock.mockResolvedValueOnce(minted(VK, now + 3_600_000));
    await pageVisitorKey();
    now += 3_000_000;
    expect(await pageVisitorKey()).toMatchObject({ ok: true, key: VK });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(heldVisitorKey()).toEqual({ key: VK, expiresAt: 1_000_000 + 3_600_000 });
  });

  test("a key that has run out is replaced", async () => {
    fetchMock.mockResolvedValueOnce(minted(VK, now + 60_000)).mockResolvedValueOnce(minted("holo_vk_second", now + 3_700_000));
    await pageVisitorKey();
    now += 61_000;
    expect(heldVisitorKey()).toBeNull();
    expect(await pageVisitorKey()).toMatchObject({ ok: true, key: "holo_vk_second" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("the world's mint limit holds: a refusal gives no key, and the next open tries again", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: "SLOW_DOWN", message: "Try again in a minute." } }), { status: 429 }));
    expect(await pageVisitorKey()).toEqual({ ok: false, message: "Try again in a minute." });
    expect(heldVisitorKey()).toBeNull();
    fetchMock.mockResolvedValueOnce(minted(VK, now + 3_600_000));
    expect(await pageVisitorKey()).toMatchObject({ ok: true });
  });
});

describe("the reporter", () => {
  function setup(held: { key: string; expiresAt: number } | null) {
    let key = held;
    const sends: { key: string; x: number; heading: number }[] = [];
    const leaves: string[] = [];
    const reporter = createVisitorReporter({
      held: () => key,
      send: async (k, p, h) => void sends.push({ key: k, x: p.x, heading: h }),
      leave: async (k) => void leaves.push(k),
    });
    return { reporter, sends, leaves, setKey: (k: typeof held) => (key = k) };
  }
  const feet = { x: 1, y: 2, z: 3 };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  test("sends nothing without a key from this page", async () => {
    const { reporter, sends } = setup(null);
    reporter.setVisitor(true);
    reporter.tick(0, feet, 0);
    await settle();
    expect(sends).toEqual([]);
  });

  test("sends with the page's key, and sends nothing for a citizen", async () => {
    const s = setup({ key: VK, expiresAt: Date.now() + 60_000 });
    s.reporter.setVisitor(true);
    s.reporter.tick(0, feet, 0.5);
    await settle();
    expect(s.sends).toEqual([{ key: VK, x: 1, heading: 0.5 }]);
    const c = setup({ key: VK, expiresAt: Date.now() + 60_000 });
    c.reporter.setVisitor(false);
    c.reporter.tick(0, feet, 0.5);
    await settle();
    expect(c.sends).toEqual([]);
  });

  test("standing still, it sends a heartbeat at the citizens' resting rate", async () => {
    const s = setup({ key: VK, expiresAt: Date.now() + 600_000 });
    s.reporter.setVisitor(true);
    for (let t = 0; t <= 2 * RESTING_INTERVAL_MS; t += 100) {
      s.reporter.tick(t, feet, 0);
      await settle();
    }
    expect(s.sends).toHaveLength(3);
  });

  test("stops when the key runs out, and leaves with its key when disposed", async () => {
    const s = setup({ key: VK, expiresAt: Date.now() + 60_000 });
    s.reporter.setVisitor(true);
    s.reporter.tick(0, feet, 0);
    await settle();
    s.setKey(null);
    s.reporter.tick(RESTING_INTERVAL_MS * 3, feet, 0);
    await settle();
    expect(s.sends).toHaveLength(1);
    const d = setup({ key: VK, expiresAt: Date.now() + 60_000 });
    d.reporter.setVisitor(true);
    d.reporter.tick(0, feet, 0);
    await settle();
    const before = d.leaves.length;
    d.reporter.dispose();
    await settle();
    expect(d.leaves.length).toBe(before + 1);
    expect(d.leaves.at(-1)).toBe(VK);
  });
});
