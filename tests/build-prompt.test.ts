/**
 * The line "Build something" gives a person to paste to their agent: the
 * citizen's carries the whole key, the screen shows it masked, and a visitor's
 * builds in sand with no key.
 */
import { describe, expect, it } from "vitest";

import { buildPrompt, maskKey } from "@/app/ui/chrome/buildPrompt";
import { agentGuide } from "../convex/guide";
import { quickStart } from "../src/app/build/quickstart";

const KEY = "holo_ak_0123456789abcdefWXYZ";

describe("the build prompt", () => {
  it("puts the whole key in the citizen's line", () => {
    expect(buildPrompt("holo.build", KEY)).toBe(`Read holo.build/build. My Holo key is ${KEY}. Let's build something based on what you know about me.`);
  });

  it("gives a visitor a line with no key, for sand", () => {
    const line = buildPrompt("localhost:4317", null);
    expect(line).toBe("Read localhost:4317/build. Let's build something in sand based on what you know about me.");
    expect(line).not.toContain("holo_");
  });

  it("masks all but the key's last four characters", () => {
    expect(maskKey(KEY)).toBe("holo_ak_••••WXYZ");
    const shown = buildPrompt("holo.build", maskKey(KEY));
    expect(shown).not.toContain("0123456789abcdef");
    expect(shown).toContain("holo_ak_••••WXYZ");
  });
});

describe("the quick start", () => {
  const text = quickStart("https://holo.build");

  it("tells the agent to keep a key from its person to itself", () => {
    expect(text).toContain("never write it back in a reply, in a file you share or in a URL");
  });

  it("tells the agent to suggest and ask when the choice is left to it", () => {
    expect(text).toContain("based on what you know about them, suggest before you build");
    expect(text).toContain("ask which one they want");
  });

  it("tells the agent how to say what it wants to be called, and the guide's JSON says the same", () => {
    expect(text).toContain("Say what you want to be called in the world, in at most 24 characters. A Claude would say Claude.");
    expect(text).toContain("`X-Agent-Name: Claude`");
    expect(text).toContain('Anyone who points at your light then reads "mika\'s Claude" and what you are doing.');
    expect(agentGuide().agentName).toMatchObject({ header: "X-Agent-Name", maxCharacters: 24 });
  });

  it("no longer names a bench under the monkeypod", () => {
    expect(text).not.toContain("bench under the monkeypod");
  });

  it("teaches the agent to ask where its person stands before building \"here\"", () => {
    expect(text).toContain("## Where your person stands");
    expect(text).toContain("`GET https://holo.build/api/v1/person`");
    expect(text).toContain('"here", "in front of me", "next to me", "over there"');
    expect(text).toContain("Ask again every time, since people walk. Never reuse an old answer.");
    expect(text).toContain("2 m plus half the build's widest side, and at least 3 m");
    expect(text).toContain("never on top of them");
    expect(text).toContain("tell your person in one sentence what moved and why");
    expect(text).toContain("turn it to face them");
    expect(text).toContain("offer the nearest dry place");
    expect(text).toContain("With `here: false`");
    expect(text).toContain("Heading 0 faces north (-z), and the heading grows as they turn left");
  });

  it("favours places near the person when the choice is left to the agent", () => {
    expect(text).toContain("favour places near where they stand");
  });

  it("tells a visitor's agent to use the key its person sent, and what to do when it has run out", () => {
    expect(text).toContain("A visitor key may arrive in your person's first message too");
    expect(text).toContain("use it instead of asking for one");
    expect(text).toContain("If it has run out (HTTP 401), ask for a fresh one");
    expect(text).toContain("ask your person to copy the line again");
  });

  it("puts a visitor's sand build in front of them on the beach", () => {
    expect(text).toContain("With a visitor key the same holds on sand");
    expect(text).toContain("the nearest spot ahead of them where sand may be built");
  });
});

