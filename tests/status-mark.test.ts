// @vitest-environment node
/**
 * The shared status mark (src/app/ui/StatusMark.tsx): each kind is one small
 * named SVG, working turns, here is green, away is a hollow ring.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import { StatusMark } from "@/app/ui/StatusMark";

const html = (kind: "working" | "here" | "away") => renderToStaticMarkup(createElement(StatusMark, { kind }));

test("each kind has its accessible name", () => {
  for (const kind of ["working", "here", "away"] as const) expect(html(kind)).toContain(`role="img" aria-label="${kind}"`);
});

test("working is three dots that turn, in the text's colour", () => {
  const w = html("working");
  expect(w).toContain('class="holo-mark-turn"');
  expect(w.match(/<circle/g)).toHaveLength(3);
  expect(w).toContain('fill="currentColor"');
});

test("here is one solid green dot and away one hollow ring", () => {
  expect(html("here").match(/<circle/g)).toHaveLength(1);
  expect(html("here")).toMatch(/fill="#3fcf75"/);
  expect(html("away")).toContain('fill="none"');
  expect(html("away")).toMatch(/stroke="#9aa3ad"/);
});
