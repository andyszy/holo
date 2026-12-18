// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import type { RepairNotice } from "@/net";
import { actionAriaLabel, noticePage, type Notice } from "@/app/ui/chrome/noticeRules";
import { RepairCard } from "@/app/ui/drawer/pages/Repairs";

const pending = {
  id: "case-1" as RepairNotice["id"], object: "bridge" as RepairNotice["object"],
  last: "filing" as RepairNotice["last"], name: "Old bridge",
  state: "pending", by: "ana", to: "mika", eligibleAt: Date.UTC(2026, 11, 20, 9),
  current: true, reviewHeld: false, canObject: true, canAppeal: false,
  text: "Mark <deck> faces", reasons: null,
} satisfies RepairNotice;

function card(changes: Partial<RepairNotice> = {}, signedIn = true) {
  return renderToStaticMarkup(createElement(RepairCard, { notice: { ...pending, ...changes }, signedIn }));
}

test("the world alert leads to the maker's durable notice with both credits, the time and the case", () => {
  const alert: Notice = { id: 1, kind: "repair", citizen: "mika", text: "Repair pending: Old bridge" };
  expect(noticePage(alert)).toEqual({ kind: "profile" });
  expect(actionAriaLabel(alert)).toContain("Profile");
  const html = card();
  expect(html).toContain("Maker: mika · Repairer: ana");
  expect(html).toContain("2026-12-20T09:00:00.000Z");
  expect(html).toContain("/api/v1/repairs?id=case-1");
  expect(html).toContain("Mark &lt;deck&gt; faces");
  expect(html).toContain("Object and pause");
  expect(html).toContain("Public and permanent");
  expect(html).not.toContain("Appeal to the steward");
  expect(card({}, false)).not.toContain("<textarea");
});

test("the public result preserves the appeal option after application but not after final judgment", () => {
  const applied = card({ state: "applied", canObject: false, canAppeal: true, reasons: "Restores access." });
  expect(applied).toContain("Steward: Restores access.");
  expect(applied).toContain("Appeal to the steward");
  expect(applied).not.toContain("Object and pause");
  expect(card({ state: "reversed", canObject: false })).not.toContain("<textarea");
});
