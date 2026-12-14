import { describe, expect, it } from "vitest";

import { LAW } from "../convex/law";
import { INVITE_GIFT_CENTS, codeFromFragment, giftAmount, invitationHeadline, invitationLink, invitationMessage } from "@/app/invite/invitation";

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
