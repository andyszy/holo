/**
 * html and body are locked for the world (globals.css), so a page that reads
 * like a document has to scroll inside itself. /account and /claim broke this
 * way once: Stripe sent people back to a Billing page they could not scroll.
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

  const read = (file: string) => readFileSync(join(__dirname, "../src/app", file), "utf8");

  it("/account uses it on its outermost element", () => {
    const view = read("account/AccountView.tsx");
    expect(view.slice(view.indexOf("return ("))).toMatch(/^return \(\s*<div className="holo-page"/);
  });

  it("/claim wraps the claim form in it", () => {
    expect(read("claim/page.tsx")).toMatch(/return \(\s*<div className="holo-page">\s*<ClaimForm \/>\s*<\/div>/);
  });

  it("an invitation from a name that isn't a citizen's wraps the claim form in it", () => {
    expect(read("invite/[name]/InviteView.tsx")).toContain('if (!inviter) return <div className="holo-page">{form}</div>;');
  });

  it("an invitation from a citizen scrolls in its own page", () => {
    const view = read("invite/[name]/InviteView.tsx");
    expect(view).toMatch(/return \(\s*<div className="invite-page">/);
    expect(view).toMatch(/\.invite-page \{ position: fixed; inset: 0; overflow-y: auto;/);
  });
});
