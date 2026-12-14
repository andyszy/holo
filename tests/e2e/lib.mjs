/** Shared helpers for the end-to-end payment checks. Sandbox only. */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const ROOT = process.cwd();
export const BASE = process.env.HOLO_E2E_URL ?? "http://localhost:4391";
export const RUN = path.join(ROOT, ".run");

export function convex(args, input) {
  return execFileSync("npx", ["convex", ...args], { cwd: ROOT, encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
}

export function rows(table, limit = 50) {
  const out = convex(["data", table, "--limit", String(limit), "--format", "jsonArray"]);
  return JSON.parse(out.slice(out.indexOf("[")));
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

/** The first frame on the page holding `selector`, waiting for it to appear. Stripe puts its fields in frames. */
async function inFrames(page, selector, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    for (const f of page.frames()) {
      const loc = f.locator(selector);
      if ((await loc.count().catch(() => 0)) > 0 && (await loc.first().isVisible().catch(() => false))) return loc.first();
    }
    if (Date.now() > end) throw new Error(`Stripe's page never showed ${selector}`);
    await page.waitForTimeout(500);
  }
}

async function maybe(page, selector, ms = 4000) {
  try {
    return await inFrames(page, selector, ms);
  } catch {
    return null;
  }
}

/** Fills Stripe's hosted Checkout page and pays with the published test card, or applies a promotion code. */
export async function payOnStripe(page, { promo } = {}) {
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });
  await (await inFrames(page, 'input[name="email"]')).fill("e2e-test@example.com");
  if (promo) {
    const add = await maybe(page, 'text=/add promotion code/i', 10_000);
    if (add) await add.click();
    await (await inFrames(page, "#promotionCode")).fill(promo);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(4000);
  }
  const card = await maybe(page, 'text="Card"', 10_000);
  if (card) await card.click();
  const number = await maybe(page, 'input[name="number"], input[placeholder="1234 1234 1234 1234"]', promo ? 4000 : 30_000);
  if (number) {
    await number.fill("4242424242424242");
    await (await inFrames(page, 'input[name="expiry"], input[placeholder="MM / YY"]')).fill("12 / 34");
    await (await inFrames(page, 'input[name="cvc"], input[placeholder="CVC"]')).fill("123");
    const name = await maybe(page, 'input[name="billingName"], input[autocomplete="cc-name"], input[name="name"]');
    if (name) await name.fill("Holo Test");
    const zip = await maybe(page, 'input[name="postalCode"], input[name="billingPostalCode"]');
    if (zip) await zip.fill("96815");
  }
  // Leave Link (Stripe's saved-details service) off: it would ask for a phone number.
  const phone = await maybe(page, 'input[type="tel"]', 2000);
  if (phone) {
    const save = await maybe(page, 'text=/Save my information/i', 2000);
    if (save) await save.click();
  }
  await page.waitForTimeout(1000);
  await page.screenshot({ path: ".run/e2e-before-submit.png", fullPage: true });
  await (await inFrames(page, 'button[type="submit"]:has-text("Pay"), button[type="submit"]:has-text("Subscribe"), button[type="submit"]:has-text("Start"), button[type="submit"]:has-text("Complete")')).click();
}

/** The deployment's recent function logs (the CLI keeps tailing, so it is cut off after a few seconds). */
export function recentLogs(seconds = 8) {
  try {
    return execFileSync("npx", ["convex", "logs", "--history", "200"], { cwd: ROOT, encoding: "utf8", timeout: seconds * 1000, stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    return String(e.stdout ?? "");
  }
}

/** This deployment's HTTP address, from .env.local (written by `npx convex dev`). */
export const SITE = /NEXT_PUBLIC_CONVEX_SITE_URL=(\S+)/.exec(readFileSync(path.join(ROOT, ".env.local"), "utf8"))?.[1] ?? "";
