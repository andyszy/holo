import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { SIGN_IN_HASH, SIGN_IN_HREF, joinCodeFrom, opensAtSignIn } from "../src/app/claim/links";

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
