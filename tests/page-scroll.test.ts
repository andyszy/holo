/**
 * html and body are locked for the world (globals.css), so a page that reads
 * like a document has to scroll inside itself. /account broke this way once:
 * Stripe sent people back to a Billing page they could not scroll.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(join(__dirname, "../src/app/globals.css"), "utf8");

function rule(selector: string): string {
  const at = CSS.indexOf(`\n${selector} {`);
  expect(at, `${selector} is in globals.css`).toBeGreaterThanOrEqual(0);
  return CSS.slice(at, CSS.indexOf("}", at));
}

describe("pages that read like a document", () => {
  it("sit on a locked body", () => {
    expect(CSS.startsWith("html,\nbody {")).toBe(true);
    expect(rule("body")).toMatch(/overflow: hidden;/);
  });

  it("get a class that fills the screen and scrolls", () => {
    const page = rule(".holo-page");
    expect(page).toMatch(/position: fixed;/);
    expect(page).toMatch(/inset: 0;/);
    expect(page).toMatch(/overflow-y: auto;/);
  });

  it("/account uses it on its outermost element", () => {
    const view = readFileSync(join(__dirname, "../src/app/account/AccountView.tsx"), "utf8");
    const markup = view.slice(view.indexOf("return ("));
    expect(markup).toMatch(/^return \(\s*<div className="holo-page"/);
  });
});
