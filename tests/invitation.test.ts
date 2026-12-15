import { describe, expect, it } from "vitest";

import { LAW } from "../convex/law";
import { INVITE_GIFT_CENTS, codeFromFragment, giftAmount, giftFromPath, invitationHeadline, invitationLink, invitationMessage } from "@/app/invite/invitation";

const CODE = "abcd-efgh-jkmn";

describe("invitation words", () => {
  it("say who invited you when there is no gift", () => {
    expect(invitationHeadline("jason")).toBe("jason invited you to Holo");
    expect(invitationHeadline("jason", null)).toBe("jason invited you to Holo");
    expect(invitationHeadline("jason", 0)).toBe("jason invited you to Holo");
    expect(invitationMessage("https://holo.build", "jason", CODE)).toBe(
      `jason invited you to Holo, an island we all build together.\n\nhttps://holo.build/invite/jason#${CODE}`,
    );
  });

  it("say what was given when there is a gift", () => {
    expect(invitationHeadline("jason", 500)).toBe("jason gave you $5 to build in Holo");
    expect(invitationMessage("https://holo.build", "jason", CODE, 500)).toBe(
      `jason gave you $5 to build beautiful things in Holo, an island we all build together.\n\nhttps://holo.build/invite/jason/gift#${CODE}`,
    );
    // An invitation that carries a gift links to /gift; one without, and every link sent before gifts, to the old path.
    expect(invitationLink("https://holo.build", "jason", CODE, 500)).toBe(`https://holo.build/invite/jason/gift#${CODE}`);
    expect(invitationLink("https://holo.build", "jason", CODE, null)).toBe(`https://holo.build/invite/jason#${CODE}`);
    expect(new URL(invitationLink("https://holo.build", "jason", CODE, 500)).search).toBe("");
  });

  it("write amounts plainly", () => {
    expect(giftAmount(500)).toBe("$5");
    expect(giftAmount(1000)).toBe("$10");
    expect(giftAmount(550)).toBe("$5.50");
  });

  it("show a name as its owner wrote it, long ones included", () => {
    const long = "a-very-long-name-of-24ch";
    expect(long).toHaveLength(24);
    expect(invitationHeadline(long)).toBe(`${long} invited you to Holo`);
    expect(invitationLink("https://holo.build", long, CODE)).toBe(`https://holo.build/invite/${long}#${CODE}`);
  });

  it("carries the gift the citizenship law gives, in cents", () => {
    expect(INVITE_GIFT_CENTS).toBe(LAW.civil.citizenship.inviteGiftUsd * 100);
    expect(INVITE_GIFT_CENTS).toBe(500);
  });
});

describe("invitation link", () => {
  it("shows the sovereign's gift in the message and the link", () => {
    const link = `https://holo.build/invite/andy/gift/20#${CODE}`;
    expect(invitationLink("https://holo.build", "andy", CODE, 2000)).toBe(link);
    expect(invitationMessage("https://holo.build", "andy", CODE, 2000)).toBe(
      `andy gave you $20 to build beautiful things in Holo, an island we all build together.\n\n${link}`,
    );
  });

  it("keeps /gift for the law's gift", () => {
    expect(invitationLink("https://holo.build", "andy", CODE, INVITE_GIFT_CENTS)).toBe(`https://holo.build/invite/andy/gift#${CODE}`);
  });

  it("puts the code in the fragment only", () => {
    const url = new URL(invitationLink("https://holo.build", "jason", CODE));
    expect(url.pathname).toBe("/invite/jason");
    expect(url.search).toBe("");
    expect(url.hash).toBe(`#${CODE}`);
    // What a browser sends to the server: everything before the fragment.
    expect(url.href.split("#")[0]).not.toContain(CODE);
  });

  it("uses the origin it is given, as on a dev server", () => {
    expect(invitationLink("http://localhost:4317", "andy", CODE)).toBe(`http://localhost:4317/invite/andy#${CODE}`);
    expect(invitationLink("http://localhost:4317/", "andy", CODE)).toBe(`http://localhost:4317/invite/andy#${CODE}`);
    expect(invitationMessage("http://localhost:4320", "andy", CODE).endsWith(`\n\nhttp://localhost:4320/invite/andy#${CODE}`)).toBe(true);
  });

  it("trims a code and escapes anything a URL would mangle", () => {
    expect(invitationLink("https://holo.build", "jason", `  ${CODE} `)).toBe(`https://holo.build/invite/jason#${CODE}`);
    expect(invitationLink("https://holo.build", "jason", "a b#c")).toBe("https://holo.build/invite/jason#a%20b%23c");
  });
});

describe("reading the gift from the path", () => {
  it("reads whole dollars from the sovereign in cents", () => {
    const max = LAW.civil.citizenship.inviteGiftMaxUsd;
    expect(giftFromPath("andy", "1")).toBe(100);
    expect(giftFromPath("andy", "20")).toBe(2000);
    expect(giftFromPath("andy", String(max))).toBe(max * 100);
  });

  it("refuses invalid amounts and other names", () => {
    for (const usd of ["0", "020", "20.5", "-3", "abc", String(LAW.civil.citizenship.inviteGiftMaxUsd + 1)]) {
      expect(giftFromPath("andy", usd)).toBeNull();
    }
    expect(giftFromPath("jason", "20")).toBeNull();
  });
});

describe("reading the code back", () => {
  it("finds the code in a fragment", () => {
    expect(codeFromFragment(`#${CODE}`)).toBe(CODE);
    expect(codeFromFragment(CODE)).toBe(CODE);
    expect(codeFromFragment(new URL(invitationLink("https://holo.build", "jason", CODE)).hash)).toBe(CODE);
  });

  it("gives null for no fragment or a bad one", () => {
    expect(codeFromFragment("")).toBeNull();
    expect(codeFromFragment("#")).toBeNull();
    expect(codeFromFragment("#%E0%A4%A")).toBeNull();
    expect(codeFromFragment("#<script>")).toBeNull();
    expect(codeFromFragment("#abc")).toBeNull();
  });
});

describe("the invite form's words", () => {
  it("tells the sovereign the most his code can give, and a citizen what it costs", async () => {
    const { giftLine } = await import("@/app/ui/drawer/pages/Invites");
    const base = { giftMicros: 5_000_000, sovereign: true, balanceMicros: 0 };
    expect(giftLine({ ...base, uses: 3, giftUsd: 20 })).toBe("Up to $60: $20 for each of 3 people, given when they join.");
    expect(giftLine({ ...base, uses: 1, giftUsd: 20 })).toBe("Up to $20 for 1 person, given when they join.");
    expect(giftLine({ ...base, sovereign: false, uses: 2, balanceMicros: 25_000_000 })).toBe(
      "Each person who joins gets $5.00 of building balance, a gift from you. $10.00 comes out of your balance when the code is made, and whatever no one takes comes back to you.",
    );
  });
});
