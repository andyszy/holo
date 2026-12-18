/**
 * GitHub's webhook for bills (LAWS/civil/bills.md): POST /github. The docket's
 * only source for bills. GitHub signs every delivery with the webhook secret;
 * nothing is read as JSON until the signature checks out, and nothing at all
 * is recorded unless the deployment has all three of:
 *
 * - GITHUB_WEBHOOK_SECRET: the secret the steward App signs with;
 * - HOLO_BILLS_REPO: the repository bills live in, "owner/name";
 * - HOLO_STEWARD_APP_ID: the steward App's numeric id, the only source of reviews.
 *
 * Without them it answers 503. Two kinds of delivery count:
 *
 * - `pull_request` opened, ready_for_review, converted_to_draft or closed, for
 *   a branch `bill/...` in that repository against its default branch, whose
 *   body's first line is "Petition: <number>". Recorded by bills.pullRequest.
 * - `check_run` completed by the steward App, named "steward", whose output
 *   text is the review document (below) for the same head commit. Recorded by
 *   bills.review, with its cost on the books.
 *
 * A signed fork PR naming an accepted petition can separately wake the private
 * contribution worker. That request does not put a bill on the docket.
 * Everything else is answered 200 and ignored. Each recorded delivery counts
 * once. The answer never repeats the body, the secret or the signature.
 */
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { type Review, REVIEW_CAPS, reviewProblem, SHA } from "./billKinds";
import { constantTimeEqual } from "./stripe";

/** The most a delivery may weigh. A pull request's payload is tens of kilobytes; a review document is at most 64 KiB. */
const MAX_BODY_BYTES = 1024 * 1024;

function answer(status: number, words: string): Response {
  return new Response(words, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** "sha256=" and the hex HMAC-SHA-256 of the raw body, as GitHub signs a delivery. */
export async function signDelivery(body: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `sha256=${hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)))}`;
}

/** Checks an `X-Hub-Signature-256` header against the raw body, in constant time. Anything malformed is refused. */
export async function verifyDelivery(body: string, header: string | null, secret: string): Promise<boolean> {
  if (!header || !/^sha256=[0-9a-f]{64}$/.test(header) || !secret) return false;
  return constantTimeEqual(header, await signDelivery(body, secret));
}

type Json = Record<string, unknown>;

function objOf(v: unknown): Json | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null;
}

/** The petition a bill names: its body's first line is exactly "Petition: <number>". */
export function petitionLine(body: unknown): number | null {
  if (typeof body !== "string") return null;
  const first = body.replace(/\r\n/g, "\n").split("\n")[0] ?? "";
  // The same rule the steward's review program applies: one space, the number, nothing else.
  const m = /^Petition: ([1-9]\d{0,8})$/.exec(first);
  return m ? Number(m[1]) : null;
}

/** The review document the steward's check run carries, as the review program and this receiver agreed it (version 1). */
export interface ReviewDocument {
  petition: number;
  pr: number;
  headSha: string;
  review: Review;
}

const DOCUMENT_KEYS = [
  "v",
  "petition",
  "pr",
  "head_sha",
  "verdict",
  "gate",
  "grounds",
  "description",
  "cost_and_risk",
  "advice",
  "charter_clauses",
  "law_files",
  "law_patches",
  "files",
  "model",
  "usd_micros",
];

/**
 * Reads a check run's output text as the review document, or says why it is
 * not one. Exactly these fields, version 1, within the caps; anything else is
 * refused:
 *
 *   { "v": 1, "petition": number, "pr": number, "head_sha": string,
 *     "verdict": "pass" | "fail", "gate": null | <a gate>, "grounds": <ground>[],
 *     "description": string, "cost_and_risk": string, "advice": string,
 *     "charter_clauses": string[], "law_files": string[],
 *     "law_patches": { "file": string, "patch": string }[], "files": string[],
 *     "model": string, "usd_micros": number }
 */
export function parseReviewDocument(text: unknown): { ok: true; doc: ReviewDocument } | { ok: false; reason: string } {
  if (typeof text !== "string" || text.length === 0) return { ok: false, reason: "the check run has no output text" };
  if (text.length > REVIEW_CAPS.document) return { ok: false, reason: "the output text is too long" };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: "the output text is not JSON" };
  }
  const d = objOf(raw);
  if (!d) return { ok: false, reason: "the output text is not a JSON object" };
  if (Object.keys(d).sort().join() !== [...DOCUMENT_KEYS].sort().join()) return { ok: false, reason: "the review document does not have exactly its fields" };
  if (d.v !== 1) return { ok: false, reason: "the review document is not version 1" };
  const whole = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 1 && (n as number) < 1e9;
  if (!whole(d.petition) || !whole(d.pr)) return { ok: false, reason: "the petition and the pull request are numbers" };
  if (typeof d.head_sha !== "string" || !SHA.test(d.head_sha)) return { ok: false, reason: "the head commit is a commit id" };
  const review = {
    verdict: d.verdict,
    gate: d.gate,
    grounds: d.grounds,
    description: d.description,
    costAndRisk: d.cost_and_risk,
    advice: d.advice,
    charterClauses: d.charter_clauses,
    lawFiles: d.law_files,
    lawPatches: Array.isArray(d.law_patches) ? d.law_patches.map((p) => (objOf(p) ? { ...(p as Json) } : p)) : d.law_patches,
    files: d.files,
    model: d.model,
    costMicros: d.usd_micros,
  };
  const problem = reviewProblem(review);
  if (problem) return { ok: false, reason: problem };
  return { ok: true, doc: { petition: d.petition as number, pr: d.pr as number, headSha: d.head_sha, review: review as Review } };
}

/** What a pull request action becomes on the docket, or null when it is not one the docket follows. */
function pullRequestAction(action: unknown, merged: unknown): "opened" | "ready" | "drafting" | "closed" | "merged" | null {
  if (action === "opened") return "opened";
  if (action === "ready_for_review") return "ready";
  if (action === "converted_to_draft") return "drafting";
  if (action === "closed") return merged === true ? "merged" : "closed";
  return null;
}

/** The webhook. Routed at POST /github in convex/http.ts. */
export const githubWebhook = httpAction(async (ctx, request) => {
  const secret = process.env.GITHUB_WEBHOOK_SECRET?.trim() ?? "";
  const repo = process.env.HOLO_BILLS_REPO?.trim() ?? "";
  const appId = process.env.HOLO_STEWARD_APP_ID?.trim() ?? "";
  if (!secret || !repo || !appId) return answer(503, "Bills are not set up on this deployment.");

  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return answer(413, "Too large.");
  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) return answer(413, "Too large.");
  if (!(await verifyDelivery(body, request.headers.get("X-Hub-Signature-256"), secret))) return answer(401, "Bad signature.");

  const delivery = request.headers.get("X-GitHub-Delivery") ?? "";
  const event = request.headers.get("X-GitHub-Event") ?? "";
  if (!/^[A-Za-z0-9-]{1,100}$/.test(delivery) || !/^[a-z_]{1,50}$/.test(event)) return answer(400, "No delivery id or event name.");
  let payload: Json | null;
  try {
    payload = objOf(JSON.parse(body));
  } catch {
    return answer(400, "Not JSON.");
  }
  if (!payload) return answer(400, "Not a JSON object.");

  const repository = objOf(payload.repository);
  const fullName = typeof repository?.full_name === "string" ? repository.full_name : "";
  if (fullName.toLowerCase() !== repo.toLowerCase()) return answer(200, "Ignored: not the bills repository.");
  const url = (pr: number) => `https://github.com/${repo}/pull/${pr}`;

  if (event === "pull_request") {
    const pull = objOf(payload.pull_request);
    const head = objOf(pull?.head);
    const base = objOf(pull?.base);
    const headRepository = objOf(head?.repo);
    const baseRepository = objOf(base?.repo);
    const pr = pull?.number;
    const headSha = head?.sha;
    if (pull && repository && baseRepository && headRepository &&
        ["opened", "reopened", "synchronize", "edited", "ready_for_review"].includes(String(payload.action)) &&
        pull.draft === false &&
        Number.isSafeInteger(repository.id) && Number.isSafeInteger(baseRepository.id) && Number.isSafeInteger(headRepository.id) &&
        (repository.id as number) > 0 && (headRepository.id as number) > 0 &&
        repository.id === baseRepository.id && headRepository.id !== repository.id &&
        baseRepository.full_name === repository.full_name && base?.ref === repository.default_branch &&
        typeof headRepository.full_name === "string" && headRepository.full_name.toLowerCase() !== repo.toLowerCase() &&
        Number.isSafeInteger(pr) && (pr as number) > 0 && payload.number === pr &&
        typeof headSha === "string" && SHA.test(headSha)) {
      const description = pull.body;
      const petition = petitionLine(description);
      if (typeof description === "string" && petition !== null) {
        if (!process.env.HOLO_DRAFT_DISPATCH_TOKEN?.trim()) return answer(503, "Contributor intake is not set up on this deployment.");
        const bodyHash = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(description)));
        const outcome = await ctx.runMutation(internal.contributions.receive, {
          delivery, repository: repo, pr: pr as number, petition, headSha, bodyHash,
        });
        return answer(200, outcome);
      }
    }
    const action = pullRequestAction(payload.action, pull?.merged);
    if (!pull || !action) return answer(200, "Ignored: not a step the docket follows.");
    const branch = typeof head?.ref === "string" ? head.ref : "";
    const headRepo = headRepository?.full_name;
    if (!/^bill\/[A-Za-z0-9._/-]{1,120}$/.test(branch)) return answer(200, "Ignored: not a bill branch.");
    if (typeof headRepo !== "string" || headRepo.toLowerCase() !== repo.toLowerCase()) return answer(200, "Ignored: a bill comes from the bills repository itself.");
    if (typeof base?.ref !== "string" || base.ref !== repository?.default_branch) return answer(200, "Ignored: a bill is made against the default branch.");
    if (!Number.isSafeInteger(pr) || (pr as number) < 1 || typeof headSha !== "string" || !SHA.test(headSha)) return answer(400, "Not a pull request.");
    const petition = petitionLine(pull.body);
    if (petition === null) return answer(200, "Ignored: the first line does not name a petition.");
    const mergeSha = action === "merged" ? pull.merge_commit_sha : null;
    if (action === "merged" && (typeof mergeSha !== "string" || !SHA.test(mergeSha))) return answer(400, "A merged pull request names its merge commit.");
    const outcome = await ctx.runMutation(internal.bills.pullRequest, {
      delivery,
      action,
      petition,
      pr: pr as number,
      url: url(pr as number),
      branch,
      headSha,
      draft: pull.draft === true,
      mergeSha: (mergeSha as string | null) ?? null,
    });
    return answer(200, outcome);
  }

  if (event === "check_run") {
    const run = objOf(payload.check_run);
    if (payload.action !== "completed" || !run) return answer(200, "Ignored: not a completed check run.");
    const app = objOf(run.app);
    if (app === null || String(app.id) !== appId) return answer(200, "Ignored: not the steward's check run.");
    if (run.name !== "steward") return answer(200, "Ignored: not the steward's check run.");
    if (!Number.isSafeInteger(run.id) || (run.id as number) < 1) return answer(400, "Not a check run.");
    const parsed = parseReviewDocument(objOf(run.output)?.text);
    if (!parsed.ok) return answer(422, `Not a review: ${parsed.reason}.`);
    const { doc } = parsed;
    if (run.head_sha !== doc.headSha) return answer(422, "Not a review: the check run and the document name different commits.");
    // The check's conclusion must say what the review says.
    if ((run.conclusion === "success") !== (doc.review.verdict === "pass")) return answer(422, "Not a review: the check's conclusion and the verdict disagree.");
    const pulls = Array.isArray(run.pull_requests) ? run.pull_requests.map((p) => objOf(p)?.number) : [];
    if (pulls.length > 0 && !pulls.includes(doc.pr)) return answer(422, "Not a review: the check run is not on that pull request.");
    const outcome = await ctx.runMutation(internal.bills.review, {
      delivery,
      checkRun: run.id as number,
      petition: doc.petition,
      pr: doc.pr,
      url: url(doc.pr),
      headSha: doc.headSha,
      review: doc.review,
    });
    return answer(200, outcome);
  }

  return answer(200, "Ignored: not an event the docket follows.");
});
