import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { type JoinLink, SIGN_IN_HASH, SIGN_IN_HREF, joinCodeFrom, opensAtSignIn, watchJoinLinks } from "../src/app/claim/links";

describe("signing in from the visitor's panel", () => {
  it("links to the claim page's phone step", () => {
    expect(SIGN_IN_HREF).toBe("/claim#sign-in");
  });

  it("takes an agent's code only from a join fragment", () => {
    expect(joinCodeFrom("#join=holo_join_example")).toBe("holo_join_example");
    expect(joinCodeFrom("?join=holo_join_example")).toBeNull();
    expect(joinCodeFrom(SIGN_IN_HASH)).toBeNull();
    expect(joinCodeFrom("#ABCD-EFGH")).toBeNull();
  });

  it("clears a replacement fragment and ignores the first check when it finishes late", async () => {
    const location = new URL("https://example.org/claim?from=beach#join=first");
    const history = { state: {}, replaceState: (_state: unknown, _title: string, path: string) => { location.href = new URL(path, location).href; } };
    const win = Object.assign(new EventTarget(), { location, history });
    vi.stubGlobal("window", win);
    const pending: { current: Promise<JoinLink> | null } = { current: null };
    const shown: JoinLink[] = [];
    let finish!: (live: boolean) => void;
    const first = new Promise<boolean>((resolve) => { finish = resolve; });
    const check = vi.fn((code: string) => code === "first" ? first : Promise.resolve(true));
    const listen = () => watchJoinLinks(pending, check, (step) => shown.push(step));
    const stop = listen();
    stop();
    const unsubscribe = listen();
    try {
      expect(location.href).toBe("https://example.org/claim?from=beach");
      const old = pending.current;
      location.hash = "#join=second";
      win.dispatchEvent(new Event("hashchange"));
      expect(location.hash).toBe("");
      expect(shown.at(-1)).toEqual({ kind: "checking" });
      await pending.current;
      expect(shown.at(-1)).toEqual({ kind: "phone", joinCode: "second" });
      finish(false);
      await old;
      expect(shown.at(-1)).toEqual({ kind: "phone", joinCode: "second" });
      expect(check.mock.calls).toEqual([["first"], ["second"]]);
    } finally {
      unsubscribe();
      vi.unstubAllGlobals();
    }
  });

  it("opens the phone step only when asked and when this world can text", () => {
    expect(opensAtSignIn(SIGN_IN_HASH, true)).toBe(true);
    expect(opensAtSignIn(SIGN_IN_HASH, false)).toBe(false);
    expect(opensAtSignIn("", true)).toBe(false);
    expect(opensAtSignIn("#ABCD-EFGH", true)).toBe(false);
  });

  it("is offered beside joining in both visitor menus", () => {
    for (const file of ["src/app/ui/chrome/AccountPanel.tsx", "src/app/ui/drawer/Drawer.tsx"]) {
      const source = readFileSync(file, "utf8");
      expect(source).toContain("href={SIGN_IN_HREF}");
      expect(source).toContain('href="/claim"');
    }
  });
});

describe("Go on a build in the record", () => {
  it("is offered from the things the build made that still stand", async () => {
    const { standingFrom } = await import("../src/app/ui/drawer/pages/RecordPage");
    const things = [
      { id: "a", createdBy: "build-1" },
      { id: "b", createdBy: "build-2" },
      { id: "c", createdBy: "build-1" },
      { id: "sand", createdBy: null },
    ] as unknown as Parameters<typeof standingFrom>[0];
    expect(standingFrom(things, "build-1").map((o) => o.id)).toEqual(["a", "c"]);
    expect(standingFrom(things, "build-3")).toEqual([]);
  });
});
