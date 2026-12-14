/** What the inspector's card shows: a citizen's build, a sand build, and nothing for what the viewer may not see. */
import { describe, expect, it } from "vitest";

import { cardFacts, type CardRow, placeCard } from "@/app/ui/chrome/inspectFacts";
import type { ThingRecord } from "@/net";

const NOW = 1_800_000_000_000;
const when = (ms: number) => `t${(ms - NOW) / 60_000}`;

const cup: CardRow = { id: "obj1" as CardRow["id"], name: "Cup", by: "andy", sand: false, expiresAt: null, createdBy: "ev1" as CardRow["createdBy"], visibility: "public" };
const cupRecord: ThingRecord = {
  kind: "built",
  event: "ev1" as Extract<ThingRecord, { kind: "built" }>["event"],
  seq: 12,
  at: NOW - 30 * 60_000,
  by: "andy",
  key: "laptop",
  model: "claude-opus-5-5",
  names: ["Cup"],
  visibility: "public",
  takenDown: null,
};

const castle: CardRow = { id: "sand1" as CardRow["id"], name: "Sandcastle", by: "", sand: true, expiresAt: NOW + 60 * 60_000, createdBy: null, visibility: "public" };
const castleRecord: ThingRecord = { kind: "sand", name: "Sandcastle", at: NOW - 11 * 60 * 60_000, expiresAt: NOW + 60 * 60_000, model: "claude-sonnet-5" };

describe("a citizen's build", () => {
  it("shows its maker, when, the agent key and the model, and opens its record", () => {
    expect(cardFacts(cup, cupRecord, NOW, when)).toEqual({
      title: "Cup",
      rows: [
        { label: "Made by", value: "andy" },
        { label: "Built", value: "t-30" },
        { label: "Agent key", value: "laptop" },
        { label: "Model", value: "claude-opus-5-5" },
      ],
      note: null,
      record: "ev1",
    });
  });

  it("while the record loads, shows what the world already says", () => {
    expect(cardFacts(cup, undefined, NOW, when)).toEqual({ title: "Cup", rows: [{ label: "Made by", value: "andy" }], note: null, record: "ev1" });
  });

  it("leaves out a model the agent did not name, and a key when the server built it", () => {
    const rows = cardFacts(cup, { ...cupRecord, key: null, model: null }, NOW, when)!.rows.map((r) => r.label);
    expect(rows).toEqual(["Made by", "Built"]);
  });

  it("says when only citizens see it", () => {
    expect(cardFacts({ ...cup, visibility: "citizens" }, cupRecord, NOW, when)!.rows.at(-1)).toEqual({ label: "Seen by", value: "Citizens only" });
  });

  it("names a system maker from the record", () => {
    expect(cardFacts({ ...cup, by: "" }, { ...cupRecord, by: "sovereign" }, NOW, when)!.rows[0]).toEqual({ label: "Made by", value: "sovereign" });
  });
});

describe("a sand build", () => {
  it("shows when it was built and washes away, and the model, and keeps no maker or record", () => {
    expect(cardFacts(castle, castleRecord, NOW, when)).toEqual({
      title: "Sandcastle",
      rows: [
        { label: "Made by", value: "Not recorded for sand" },
        { label: "Built", value: "t-660" },
        { label: "Washes away", value: "t60" },
        { label: "Model", value: "claude-sonnet-5" },
      ],
      note: "Sand on the beach leaves no mark on the record.",
      record: null,
    });
  });

  it("is gone once it has washed away", () => {
    expect(cardFacts(castle, castleRecord, NOW + 61 * 60_000, when)).toBeNull();
  });
});

describe("what the viewer may not see", () => {
  it("an object the world does not show them (taken down, removed, citizens only) has no card", () => {
    expect(cardFacts(undefined, cupRecord, NOW, when)).toBeNull();
    expect(cardFacts(undefined, undefined, NOW, when)).toBeNull();
  });

  it("a record the server withholds (taken down since the row arrived) has no card", () => {
    expect(cardFacts(cup, null, NOW, when)).toBeNull();
  });
});

describe("where the card goes", () => {
  it("beside the point when it fits", () => {
    expect(placeCard(100, 100, 300, 160, 1200, 800)).toEqual({ left: 114, top: 114 });
  });
  it("to the left and above near the bottom right corner", () => {
    expect(placeCard(1150, 760, 300, 160, 1200, 800)).toEqual({ left: 836, top: 586 });
  });
  it("inside a narrow phone screen", () => {
    const { left, top } = placeCard(200, 400, 350, 180, 390, 844);
    expect(left).toBe(20);
    expect(top).toBe(414);
  });
});
