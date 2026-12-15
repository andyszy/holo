/**
 * A session must be refreshed off the world's socket. The Convex client stops
 * its socket while it waits for a fresh access token, so a refresh sent on that
 * socket never leaves: a citizen away for longer than a token lives (a minute)
 * came back as a visitor on a page that loaded nothing. Found on the dev world
 * on 2026-12-14 and proved in a browser; this guards the wiring.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vitest";

const source = readFileSync(join(__dirname, "../../src/net/connection.ts"), "utf8");

test("the session is refreshed and ended over plain HTTP, never over the world's socket", () => {
  expect(source).toMatch(/new ConvexHttpClient\(url\)/);
  expect(source).toMatch(/http\.mutation\(api\.auth\.refreshSession/);
  expect(source).toMatch(/http\.mutation\(api\.auth\.signOut/);
  expect(source).not.toMatch(/client\.mutation\(api\.auth\./);
});
