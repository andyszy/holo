// @vitest-environment node
/**
 * The shared status mark (src/app/ui/StatusMark.tsx): each kind is one small
 * named SVG. Working turns, here is a solid green dot, away a hollow grey
 * ring, waiting an amber ring half full, out the away ring struck through.
 * Colours come from `--holo-mark-*`, which the light drawer sets darker.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import { MARK_LIGHT, StatusMark, type StatusKind } from "@/app/ui/StatusMark";

const KINDS: StatusKind[] = ["working", "here", "away", "waiting", "out"];
const html = (kind: StatusKind, label?: string) => renderToStaticMarkup(createElement(StatusMark, { kind, label }));

test("each kind has its accessible name, and a label can say more", () => {
  for (const kind of KINDS.filter((k) => k !== "out")) expect(html(kind)).toContain(`role="img" aria-label="${kind}"`);
  expect(html("out")).toContain('aria-label="out until next month"');
  expect(html("working", "ruling on a petition")).toContain('aria-label="ruling on a petition"');
});

test("working is three dots that turn, in the text's colour", () => {
  const w = html("working");
  expect(w).toContain('class="holo-mark-turn"');
  expect(w.match(/<circle/g)).toHaveLength(3);
  expect(w).toContain('fill="currentColor"');
});

test("here is one solid green dot and away one hollow grey ring", () => {
  expect(html("here").match(/<circle/g)).toHaveLength(1);
  expect(html("here")).toContain("fill:var(--holo-mark-green, #3fcf75)");
  expect(html("away")).toContain("fill:none");
  expect(html("away")).toContain("stroke:var(--holo-mark-grey, #9aa3ad)");
});

test("waiting is an amber ring half full, and out the away ring struck through", () => {
  expect(html("waiting")).toContain("stroke:var(--holo-mark-amber, #e0a23a)");
  expect(html("waiting")).toContain("<path");
  expect(html("out")).toContain("stroke:var(--holo-mark-grey, #9aa3ad)");
  expect(html("out")).toMatch(/<path[^>]*d="M3.2 8.8 8.8 3.2"/);
});

test("the light drawer's colours reach 3:1 on its paper", () => {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const paper = lum("#fbfaf7");
  for (const color of Object.values(MARK_LIGHT)) expect((paper + 0.05) / (lum(color) + 0.05)).toBeGreaterThanOrEqual(3);
});
