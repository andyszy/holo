#!/usr/bin/env node
/**
 * Records what enact.yml did in production's Convex, through the internal
 * mutations in convex/acts.ts:
 *
 *   node scripts/enact/record.mjs deployed   acts:deployed {sha}
 *   node scripts/enact/record.mjs proclaim   acts:proclaim {sha, pr, petition}
 *   node scripts/enact/record.mjs stall      acts:stall    {sha, step}
 *
 * Env: CONVEX_DEPLOY_KEY (passed through to the Convex command, never
 * printed), SHA, and PR and PETITION for proclaim. For stall, either STEP,
 * or STEPS_JSON (the workflow's `steps` context) with STEP_ORDER (step ids,
 * comma separated): the first of those whose outcome is failure is the step
 * named, or else the first that never finished.
 *
 * Every value is checked and the arguments are built as JSON here, then
 * handed to the Convex command as one argument with no shell in between.
 * Run from the repository root after `pnpm install`. No dependencies.
 */
import { spawnSync } from "node:child_process";

function fail(message) {
  console.error(message);
  process.exit(1);
}

const what = process.argv[2];
const env = process.env;
if (!env.CONVEX_DEPLOY_KEY) fail("CONVEX_DEPLOY_KEY is not set.");
const sha = env.SHA ?? "";
if (!/^[0-9a-f]{40}$/.test(sha)) fail("SHA is not a full commit.");

/** @param {string | undefined} v @param {string} name */
function positive(v, name) {
  if (!/^[1-9][0-9]{0,8}$/.test(v ?? "")) fail(`${name} is not a positive whole number.`);
  return Number(v);
}

function failedStep() {
  if (env.STEP) return env.STEP;
  let steps;
  try {
    steps = JSON.parse(env.STEPS_JSON ?? "");
  } catch {
    fail("STEPS_JSON is not JSON.");
  }
  const order = (env.STEP_ORDER ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const failed = order.find((id) => steps?.[id]?.outcome === "failure");
  const unfinished = order.find((id) => steps?.[id]?.outcome !== "success");
  return failed ?? unfinished ?? "unknown";
}

let fn;
let args;
if (what === "deployed") {
  fn = "acts:deployed";
  args = { sha };
} else if (what === "proclaim") {
  fn = "acts:proclaim";
  args = { sha, pr: positive(env.PR, "PR"), petition: positive(env.PETITION, "PETITION") };
} else if (what === "stall") {
  fn = "acts:stall";
  const step = failedStep();
  if (!/^[a-z0-9-]{1,40}$/.test(step)) fail("The step name is not a short id.");
  args = { sha, step };
} else {
  fail("usage: record.mjs deployed | proclaim | stall");
}

const json = JSON.stringify(args);
console.log(`Running ${fn} ${json}`);
const run = spawnSync("./node_modules/.bin/convex", ["run", fn, json], { stdio: "inherit", env });
if (run.error) fail(`Could not start the Convex command: ${run.error.message}`);
process.exit(run.status ?? 1);
