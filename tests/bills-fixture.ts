/**
 * Shared set-up for the bill tests: a citizen, petitions ruled on by the
 * steward (through the log, as rulings.finish writes them), and review
 * documents and webhook deliveries shaped as GitHub sends them, written by hand.
 */
import { api, internal } from "../convex/_generated/api";
import { signDelivery } from "../convex/github";
import { sessionIdentity, type World, world } from "./setup";

export const REPO = "holo-test/holo";
export const APP_ID = "424242";
export const SECRET = "whsec_test_x";
export const HEAD = "a".repeat(40);
export const MERGE = "b".repeat(40);

/** The act projection and its backing proclamation, as written by acts.proclaim. */
export async function speechAct(t: World, number: 17 | 18, lawFiles = ["LAWS/civil/speech.md"]) {
  await t.run(async ctx => {
    const at = Date.now();
    const clock = (await ctx.db.query("clock").first())!;
    const seq = clock.seq + 1;
    const petition = (await ctx.db.query("events").first())!._id;
    const sha = number === 17 ? HEAD : MERGE;
    const pr = number + 100;
    await ctx.db.patch("clock", clock._id, { seq });
    const event = await ctx.db.insert("events", {
      kind: "act.enacted", at, reality: "main", seq, visibility: "public", law: "LAWS/civil/bills.md",
      payload: { number, petition, lawFiles, act: 1, sha, pr, description: "Speech" },
      author: { kind: "system", name: "sovereign" },
    });
    await ctx.db.insert("acts", { reality: "main", number: 1, at, sha, petition: number, event, petitionEvent: petition, pr });
  });
}

/** A fresh world with one citizen, andy, who files petitions. */
export async function withCitizen(): Promise<{ t: World; andy: ReturnType<World["withIdentity"]> }> {
  const t = world();
  const { code } = await t.mutation(internal.claim.mint, {});
  const claimed = await t.mutation(api.claim.claim, { code });
  if (claimed.status !== "complete") throw new Error("claim failed");
  return { t, andy: t.withIdentity(sessionIdentity(claimed.tokens.accessToken)) };
}

/** Files a petition and has the steward rule on it. Returns its number. */
export async function ruled(
  t: World,
  andy: ReturnType<World["withIdentity"]>,
  text: string,
  decision: "accepted" | "declined",
  changeKind: "world" | "natural_law" | "civil_law" | null,
): Promise<number> {
  const { number } = await andy.mutation(api.petitions.file, { text });
  const row = (await t.run((ctx) => ctx.db.query("petitions").collect())).find((p) => p.number === number)!;
  await t.mutation(internal.log.append, {
    reality: "main",
    author: { kind: "system", name: "steward" },
    kind: "petition.ruled",
    payload: {
      petition: row.event,
      number,
      decision,
      changeKind,
      summary: decision === "accepted" ? "Accepted." : "Declined.",
      reasons: "The reasons.",
      costAndRisk: "Small.",
      charterClauses: [],
      lawFiles: [],
      model: "claude-fable-5-2",
      usage: { inputTokens: 1, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, cacheReadTokens: 0, outputTokens: 1 },
      costMicros: 48,
      requestId: null,
    },
    visibility: "public",
  });
  return number;
}

/** A review document as the steward's review program writes it into the check run's output text. */
export function reviewDocument(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 1,
    petition: 1,
    pr: 7,
    head_sha: HEAD,
    verdict: "pass",
    gate: null,
    grounds: [],
    description: "Ships up to 120 m may sail 60 m offshore.",
    cost_and_risk: "Small: one number and one check.",
    advice: "Ships that far out are hard to reach on foot.",
    charter_clauses: ["article-2.6"],
    law_files: ["LAWS/natural/building.md"],
    law_patches: [{ file: "LAWS/natural/building.md", patch: "@@ -1,3 +1,3 @@\n ---\n-max_offshore_meters: 30\n+max_offshore_meters: 60\n ---\n" }],
    files: ["LAWS/natural/building.md", "convex/law.ts", "src/hooks/placement.ts"],
    model: "claude-fable-5-2",
    usd_micros: 123_456,
    ...over,
  };
}

/** A pull_request delivery's payload. */
export function pullRequestPayload(action: string, over: { pr?: number; body?: string | null; branch?: string; draft?: boolean; merged?: boolean; repo?: string; headRepo?: string; base?: string } = {}) {
  const repo = over.repo ?? REPO;
  return {
    action,
    number: over.pr ?? 7,
    pull_request: {
      number: over.pr ?? 7,
      html_url: "https://evil.example/not-the-pr",
      body: over.body === undefined ? "Petition: 1\n\nShips may sail further out." : over.body,
      draft: over.draft ?? true,
      merged: over.merged ?? false,
      merge_commit_sha: over.merged ? MERGE : null,
      head: { ref: over.branch ?? "bill/1-ships-offshore", sha: HEAD, repo: { full_name: over.headRepo ?? repo } },
      base: { ref: over.base ?? "main", repo: { full_name: repo } },
    },
    repository: { full_name: repo, default_branch: "main" },
  };
}

/** A check_run delivery's payload, from the steward App unless told otherwise. */
export function checkRunPayload(doc: Record<string, unknown> | string, over: { appId?: number; name?: string; headSha?: string; conclusion?: string; id?: number; prs?: number[]; repo?: string } = {}) {
  const verdict = typeof doc === "string" ? "pass" : doc.verdict;
  return {
    action: "completed",
    check_run: {
      id: over.id ?? 9001,
      name: over.name ?? "steward",
      head_sha: over.headSha ?? HEAD,
      conclusion: over.conclusion ?? (verdict === "pass" ? "success" : "failure"),
      app: { id: over.appId ?? Number(APP_ID), slug: "holo-steward" },
      output: { title: "Steward review", summary: "In plain words.", text: typeof doc === "string" ? doc : JSON.stringify(doc) },
      pull_requests: (over.prs ?? [7]).map((number) => ({ number })),
    },
    repository: { full_name: over.repo ?? REPO, default_branch: "main" },
  };
}

export function setBillsEnv(): void {
  process.env.GITHUB_WEBHOOK_SECRET = SECRET;
  process.env.HOLO_BILLS_REPO = REPO;
  process.env.HOLO_STEWARD_APP_ID = APP_ID;
}

export function clearBillsEnv(): void {
  delete process.env.GITHUB_WEBHOOK_SECRET;
  delete process.env.HOLO_BILLS_REPO;
  delete process.env.HOLO_STEWARD_APP_ID;
}

let deliveries = 0;

/** POSTs a delivery to /github as GitHub would: signed with `secret`, with its event name and a fresh delivery id unless one is given. */
export async function deliver(t: World, event: string, payload: unknown, opts: { secret?: string; delivery?: string; signature?: string } = {}): Promise<{ status: number; text: string; delivery: string }> {
  const body = JSON.stringify(payload);
  const delivery = opts.delivery ?? `0000-delivery-${++deliveries}`;
  const res = await t.fetch("/github", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-GitHub-Event": event,
      "X-GitHub-Delivery": delivery,
      "X-Hub-Signature-256": opts.signature ?? (await signDelivery(body, opts.secret ?? SECRET)),
    },
    body,
  });
  return { status: res.status, text: await res.text(), delivery };
}

export async function ofKind(t: World, kind: string) {
  return (await t.run((ctx) => ctx.db.query("events").collect())).filter((e) => e.kind === kind);
}
