#!/usr/bin/env node
/**
 * Finds whether the commit enact.yml just deployed came from a merged bill,
 * and if so which pull request and which petition. It writes three step
 * outputs: act ("true" or "false"), pr and petition (numbers, or empty).
 *
 * A bill is a pull request in this repository from a branch named bill/...,
 * merged as exactly this commit, whose body starts with the line
 * "Petition: N". Everything read here is data; nothing from it is run, and
 * only checked numbers leave this script.
 *
 * It fails (and the deploy records a stall) when the commit looks like an
 * act but cannot be matched to one bill, so an act is never left silently
 * unproclaimed.
 *
 * Env: GITHUB_TOKEN (the workflow's own read-only token), GITHUB_REPOSITORY,
 * SHA, GITHUB_OUTPUT. No dependencies.
 */
import { appendFileSync } from "node:fs";

const { GITHUB_TOKEN, GITHUB_REPOSITORY: repo, SHA: sha, GITHUB_OUTPUT } = process.env;
if (!GITHUB_TOKEN || !repo || !sha || !GITHUB_OUTPUT) fail("GITHUB_TOKEN, GITHUB_REPOSITORY, SHA and GITHUB_OUTPUT must be set.");
if (!/^[0-9a-f]{40}$/.test(sha)) fail("SHA is not a full commit.");
if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo)) fail("GITHUB_REPOSITORY is not owner/name.");

function fail(message) {
  console.error(message);
  process.exit(1);
}

async function get(path) {
  const reply = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${GITHUB_TOKEN}`,
      "x-github-api-version": "2022-11-28",
      "user-agent": "holo-enact",
    },
    signal: AbortSignal.timeout(30_000),
  });
  if (!reply.ok) fail(`GitHub answered ${reply.status} to GET ${path.replace(/\?.*$/, "")}.`);
  return reply.json();
}

function output(act, pr, petition) {
  appendFileSync(GITHUB_OUTPUT, `act=${act}\npr=${pr}\npetition=${petition}\n`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The steward titles every act "Act: ... (Petition N, #PR)" when it merges.
const commit = await get(`/commits/${sha}`);
const looksLikeAct = /^Act: /.test(String(commit?.commit?.message ?? ""));

// GitHub can take a moment to link a fresh merge commit to its pull request.
let bills = [];
for (let attempt = 1; attempt <= (looksLikeAct ? 6 : 2); attempt++) {
  const pulls = await get(`/commits/${sha}/pulls?per_page=100`);
  if (!Array.isArray(pulls)) fail("GitHub did not answer with a list of pull requests.");
  bills = pulls.filter(
    (p) =>
      p?.merged_at &&
      p.merge_commit_sha === sha &&
      typeof p.head?.ref === "string" &&
      p.head.ref.startsWith("bill/") &&
      p.head?.repo?.full_name === repo &&
      p.base?.repo?.full_name === repo &&
      p.base?.ref === p.base?.repo?.default_branch,
  );
  if (bills.length > 0) break;
  await sleep(10_000);
}

if (bills.length === 0) {
  if (looksLikeAct) fail("This commit is titled as an act, but no merged bill/ pull request produced it.");
  console.log("This commit did not come from a merged bill. Nothing to proclaim.");
  output("false", "", "");
  process.exit(0);
}
if (bills.length > 1) fail(`This commit matches ${bills.length} merged bills; expected one.`);

const pr = bills[0].number;
if (!Number.isSafeInteger(pr) || pr <= 0) fail("The bill has no pull request number.");
const firstLine = String(bills[0].body ?? "").split("\n", 1)[0].replace(/\r$/, "");
const match = /^Petition: ([1-9][0-9]{0,8})$/.exec(firstLine);
if (!match) fail(`Bill #${pr} was merged as this commit, but its body does not start with "Petition: N".`);
const petition = Number(match[1]);

console.log(`This commit is the act of bill #${pr}, for petition ${petition}.`);
output("true", String(pr), String(petition));
