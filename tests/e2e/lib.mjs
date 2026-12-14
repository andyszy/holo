/** Shared helpers for the end-to-end payment checks. Sandbox only. */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const ROOT = process.cwd();
export const BASE = process.env.HOLO_E2E_URL ?? "http://localhost:4391";
export const RUN = path.join(ROOT, ".run");

// The Convex CLI signals its whole process group when it exits, which would stop this script and the
// web server; perl's setpgrp gives it a group of its own.
export function convex(args, input) {
  return execFileSync("perl", ["-e", "setpgrp(0,0); exec @ARGV", "npx", "convex", ...args], { cwd: ROOT, encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
}

export function rows(table, limit = 50) {
  const out = convex(["data", table, "--limit", String(limit), "--format", "jsonArray"]);
  const at = out.indexOf("[");
  return at < 0 ? [] : JSON.parse(out.slice(at)); // an empty table prints a sentence, not []
}

/** Mints a claim code into .run/claim-code.txt and returns it, without printing it. */
export function mintClaimCode() {
  mkdirSync(RUN, { recursive: true });
  const out = convex(["run", "claim:mint"]);
  const code = JSON.parse(out.slice(out.indexOf("{"))).code;
  writeFileSync(path.join(RUN, "claim-code.txt"), code, { mode: 0o600 });
  return readFileSync(path.join(RUN, "claim-code.txt"), "utf8");
}

export function stripeCli(args) {
  return execFileSync("stripe", ["--project-name", "holo", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

export async function waitFor(check, what, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

export function printLedgers() {
  for (const table of ["reserve", "treasury"]) {
    console.log(`\n${table}:`);
    for (const r of rows(table).sort((a, b) => a._creationTime - b._creationTime)) {
      console.log(`  ${r.kind.padEnd(14)} ${String(r.amountCents).padStart(5)} cents  balance ${String(r.balanceAfterCents).padStart(5)}  ${r.stripe?.mode ?? ""}  ${r.memo}`);
    }
  }
}

/** Waits for Stripe's hosted Checkout page and returns its visible text (the order summary is in the main frame). */
export async function checkoutSummary(page) {
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });
  await page.locator('[data-testid="product-summary"]').waitFor({ timeout: 60_000 });
  return (await page.locator('[data-testid="product-summary"]').innerText()).replace(/\s+/g, " ");
}

/** The deployment's recent function logs (the CLI keeps tailing, so it is cut off after a few seconds). */
export function recentLogs(seconds = 8) {
  try {
    return execFileSync("perl", ["-e", "setpgrp(0,0); exec @ARGV", "npx", "convex", "logs", "--history", "200"], { cwd: ROOT, encoding: "utf8", timeout: seconds * 1000, stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    return String(e.stdout ?? "");
  }
}

/** This deployment's HTTP address, from .env.local (written by `npx convex dev`). */
export const SITE = /NEXT_PUBLIC_CONVEX_SITE_URL=(\S+)/.exec(readFileSync(path.join(ROOT, ".env.local"), "utf8"))?.[1] ?? "";

/** Opens a page of the app, retrying while the server restarts. */
export async function visit(page, url) {
  for (let i = 0; ; i++) {
    try {
      await page.goto(url);
      return;
    } catch (e) {
      if (i > 20) throw e;
      await page.waitForTimeout(1000);
    }
  }
}

/** The page's main text, reloading it if the server was away when it loaded. */
export async function mainText(page) {
  const main = page.locator("main");
  if (!(await main.count())) {
    await visit(page, page.url());
    return "";
  }
  return (await main.innerText()).replace(/\s+/g, " ");
}

export async function retry(fn, times = 3) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= times) throw e;
      console.log(`  (retrying: ${String(e.message).split("\n")[0].slice(0, 120)})`);
    }
  }
}
