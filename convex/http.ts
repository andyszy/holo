/**
 * The building API for agents, under /api/v1/. JSON in and out. Building
 * routes need `Authorization: Bearer <agent key>`; a key carries its citizen's
 * rights and no more. Errors are `{error: {code, message, law, details}}`.
 * Any call with a key may say what its agent wants to be called in the world
 * in `X-Agent-Name` (LAWS/civil/agents.md, "Seen at work").
 * Every build goes through the one entry point, buildNode.run.
 */
import { httpRouter } from "convex/server";
import { ConvexError } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { type ActionCtx, httpAction } from "./_generated/server";
import { DRAFT_MAX_MICROS, DRAFT_MODEL } from "./billDrafts";
import { sendFor } from "./conversations";
import { HARNESS, LAW, LAW_TEXTS } from "./law";
import { githubWebhook } from "./github";
import { agentGuide } from "./guide";
import { stripeWebhook } from "./payments";
import { personAnswer, VISITOR_AWAY_MESSAGE } from "./person";
import { constantTimeEqual } from "./stripe";
import { siteOrigin, watchLink } from "./watch";
import { AGENT_NAME_HEADER, agentName } from "../src/hooks/agent";
import { groundHeight } from "../src/hooks/terrain";
import { EXAMPLES } from "../src/app/build/examples";
import { originOf, quickStart } from "../src/app/build/quickstart";
import { observedBuildSignal } from "./agentDiagnostics";
import { publicRefusal } from "../src/hooks/refusals";

const http = httpRouter();

const HEADERS = { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: HEADERS });
}

function fail(status: number, code: string, message: string, law?: string, details?: unknown, visitor = false): Response {
  // A visitor's refusal says, beside its own reason, what citizenship is for.
  const beyondSand = visitor ? { beyondSand: `${LAW.civil.sand.needsCitizenship}.` } : {};
  return json({ error: { code, message, law: law ?? null, details: details ?? null, ...beyondSand } }, status);
}

/** 429: too much, too fast. Retry-After says when to try again, in seconds. */
function tooMany(code: string, message: string, law: string, retryAfterSeconds: number, visitor = false): Response {
  const res = fail(429, code, message, law, { retryAfterSeconds }, visitor);
  res.headers.set("retry-after", String(retryAfterSeconds));
  return res;
}

/** The id the per-key limits count against: the agent key, or the visitor key. */
const holderOf = (a: Agent) => (a.visitor ? (a.visitorKey as string) : (a.keyId as string));

/** Run `work` holding the key's one in-flight slot, counted as a check or a commit. */
async function limited(ctx: ActionCtx, agent: Agent, mode: "check" | "commit", work: () => Promise<Response>): Promise<Response> {
  const slot = await ctx.runMutation(internal.limits.begin, { holder: holderOf(agent), mode, visitor: agent.visitor });
  if (!slot.ok) {
    return tooMany(slot.code, slot.message, slot.law, slot.retryAfterSeconds, agent.visitor);
  }
  try {
    return await work();
  } finally {
    await ctx.runMutation(internal.limits.end, { flight: slot.flight });
  }
}

type Agent = (
  | { visitor: false; keyId: Id<"agentKeys">; keyName: string; citizen: Id<"citizens">; citizenName: string }
  | { visitor: true; visitorKey: Id<"visitorKeys"> }
) & {
  /** What the agent asked to be called in the world, or null. */
  called: string | null;
};

/** What the builder is, as the internal functions want it. */
const whoOf = (a: Agent) => (a.visitor ? { visitorKey: a.visitorKey } : { citizen: a.citizen, key: a.keyId });

async function announce(ctx: ActionCtx, agent: Agent, started: number, notice: ReturnType<typeof publicRefusal>) {
  if (!notice) return;
  try {
    const holder = agent.visitor ? { visitorKey: agent.visitorKey } : { key: agent.keyId };
    await ctx.runMutation(internal.sites.announceRefusal, { ...holder, started, notice });
  } catch (error) {
    console.error("Could not publish the refusal notice", error);
  }
}

/** Note what the key did, for its twinkle (convex/beings.ts). Never fails the request. */
async function seen(ctx: ActionCtx, agent: Agent, act: "person" | "site" | "check" | "commit", place?: { x: number; y: number; z: number }): Promise<void> {
  try {
    await ctx.runMutation(internal.beings.note, { holder: holderOf(agent), ...whoOf(agent), act, ...(place ? { place } : {}), ...(agent.called ? { called: agent.called } : {}) });
  } catch (e) {
    console.warn("beings.note", e);
  }
}

/** The middle of the first thing a commit placed. */
function placeOf(result: unknown): { x: number; y: number; z: number } | undefined {
  const b = (result as { objects?: { bounds?: { min?: number[]; max?: number[] } }[] }).objects?.[0]?.bounds;
  if (!b?.min || !b.max || b.min.length < 3 || b.max.length < 3) return undefined;
  const [x, y, z] = [0, 1, 2].map((i) => (b.min![i]! + b.max![i]!) / 2) as [number, number, number];
  return [x, y, z].every(Number.isFinite) ? { x, y, z } : undefined;
}

async function agentOf(ctx: ActionCtx, req: Request, pickup = false): Promise<Agent | Response> {
  const header = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(header);
  if (!m) return fail(401, "NO_KEY", "Send your agent key as `Authorization: Bearer <key>`. A citizen makes one for their agent.", "LAWS/natural/building.md");
  const key = m[1]!;
  const visitor = key.startsWith("holo_vk_");
  // The name is checked before anything is read, counted or charged.
  const name = agentName(req.headers.get(AGENT_NAME_HEADER), { agents: LAW.civil.agents, building: LAW.natural.building });
  if (name.problem) return fail(422, "BAD_AGENT_NAME", name.problem, "LAWS/civil/agents.md#max_agent_name_characters", { header: AGENT_NAME_HEADER }, visitor);
  if (visitor) {
    const v = await ctx.runQuery(internal.sand.resolveVisitor, { key, pickup });
    if (!v) return fail(401, "BAD_KEY", "That visitor key is unknown or has expired. Ask for a new one: POST /api/v1/visitor.", "LAWS/civil/sand.md");
    return { visitor: true, visitorKey: v.visitorKey, called: name.called };
  }
  const agent = await ctx.runQuery(internal.agents.resolve, { key });
  if (!agent) return fail(401, "BAD_KEY", "That key is unknown or has been revoked.", "LAWS/natural/building.md");
  return { visitor: false, ...agent, called: name.called };
}

async function body(req: Request): Promise<Record<string, unknown> | Response> {
  try {
    const b = (await req.json()) as unknown;
    if (b === null || typeof b !== "object" || Array.isArray(b)) return fail(400, "BAD_JSON", "Send a JSON object.");
    return b as Record<string, unknown>;
  } catch {
    return fail(400, "BAD_JSON", "The body is not JSON.");
  }
}

function refused(e: unknown, agent?: Agent): Response {
  if (e instanceof ConvexError) {
    const d = e.data as { code?: string; message?: string; law?: string };
    const message = d.message ?? "Refused.";
    const visitor = agent?.visitor ?? false;
    if (d.code === "SLOW_DOWN") return tooMany(d.code, message, "LAWS/civil/sand.md#visitor_keys_per_minute", 60 - Math.floor((Date.now() / 1000) % 60), visitor);
    if (d.code === "SITES_FULL") return tooMany(d.code, message, d.law ?? "LAWS/natural/building.md#max_live_sites", 30, visitor);
    return fail(422, d.code ?? "REFUSED", message, visitor ? "LAWS/civil/sand.md" : undefined, undefined, visitor);
  }
  throw e;
}

const route = (path: string, method: "GET" | "POST" | "PUT" | "DELETE" | "OPTIONS", handler: (ctx: ActionCtx, req: Request) => Promise<Response>) =>
  http.route({ path, method, handler: httpAction(handler) });

route("/api/v1/share-picture", "GET", async (ctx, req) => {
  const ref = new URL(req.url).searchParams.get("ref") ?? "";
  const id = await ctx.runQuery(internal.share.picture, { ref });
  const blob = id ? await ctx.storage.get(id) : null;
  return new Response(blob, { status: blob ? 200 : 404, headers: { "Cache-Control": "no-store", "Content-Type": "image/png" } });
});

async function workerBody(req: Request) {
  const token = process.env.HOLO_DRAFT_TOKEN?.trim();
  if (!token || !constantTimeEqual(req.headers.get("authorization") ?? "", `Bearer ${token}`)) {
    return fail(401, "UNAUTHORIZED", "A drafting worker token is required.");
  }
  return body(req);
}

route("/api/v1/bills/claim", "POST", async (ctx, req) => {
  const b = await workerBody(req);
  if (b instanceof Response) return b;
  if (typeof b.runId !== "string" || !/^[1-9]\d{0,19}$/.test(b.runId) || b.model !== DRAFT_MODEL || b.maxMicros !== DRAFT_MAX_MICROS) {
    return fail(400, "BAD_CLAIM", "Invalid run, model or draft limit.");
  }
  return json({ claim: await ctx.runMutation(internal.billDrafts.claim, { runId: b.runId }) });
});

route("/api/v1/bills/finish", "POST", async (ctx, req) => {
  const b = await workerBody(req);
  if (b instanceof Response) return b;
  const { id, outcome, costMicros, pr } = b;
  if (typeof id !== "string" || (outcome !== "opened" && outcome !== "failed" && outcome !== "skipped") ||
      (costMicros !== null && (typeof costMicros !== "number" || !Number.isSafeInteger(costMicros) || costMicros < 0 || costMicros > DRAFT_MAX_MICROS)) ||
      (pr !== undefined && (typeof pr !== "number" || !Number.isSafeInteger(pr) || pr <= 0))) {
    return fail(400, "BAD_FINISH", "Invalid claim, outcome, cost or pull request.");
  }
  const ok = await ctx.runMutation(internal.billDrafts.finish, { id, outcome, costMicros, pr });
  return ok ? json({ ok }) : fail(409, "CLAIM_CONFLICT", "Unknown claim or conflicting settlement.");
});

route("/api/v1/guide", "GET", async (_ctx, req) => {
  const guide = agentGuide();
  if (new URL(req.url).searchParams.get("format") === "md") return new Response(guide.markdown, { headers: { "content-type": "text/markdown; charset=utf-8" } });
  return json(guide);
});

route("/api/v1/laws", "GET", async () => json({ files: LAW_TEXTS, harness: Object.keys(HARNESS) }));

route("/api/v1/petitions", "GET", async (ctx, req) => {
  const q = new URL(req.url).searchParams;
  const numItems = Number(q.get("limit") ?? 20);
  if (!Number.isSafeInteger(numItems) || numItems < 1) return fail(400, "BAD_LIMIT", "Give a positive whole number for limit.");
  const cursor = q.get("cursor");
  try {
    return json(await ctx.runQuery(internal.petitions.docketForAgent, { paginationOpts: { numItems, cursor } }));
  } catch (e) {
    if (cursor !== null && e instanceof Error && e.message.includes("InvalidCursor")) return fail(400, "BAD_CURSOR", "Use the previous page's continueCursor.");
    throw e;
  }
});

http.route({
  pathPrefix: "/api/v1/petitions/",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const raw = new URL(req.url).pathname.slice("/api/v1/petitions/".length);
    const number = Number(raw);
    const petition = /^\d+$/.test(raw) && Number.isSafeInteger(number) ? await ctx.runQuery(internal.petitions.oneForAgent, { number }) : null;
    return petition ? json(petition) : fail(404, "NO_SUCH_PETITION", "There is no such petition.", "LAWS/civil/petitions.md");
  }),
});

async function citizenPost(ctx: ActionCtx, req: Request, to: "petitions" | "steward"): Promise<Response> {
  const agent = await agentOf(ctx, req);
  if (agent instanceof Response) return agent;
  if (agent.visitor) return fail(403, "NEEDS_CITIZENSHIP", "Asking and filing need a citizen's key.", "LAWS/civil/agents.md", undefined, true);
  const b = await body(req);
  if (b instanceof Response) return b;
  if (typeof b.text !== "string") return fail(400, "BAD_TEXT", 'Send {"text": "..."}.');
  try {
    if (to === "steward") return json(await sendFor(ctx, agent.citizen, b.text, agent.keyId));
    const { number } = await ctx.runMutation(internal.petitions.fileFor, { citizen: agent.citizen, text: b.text, agent: agent.keyName, key: agent.keyId });
    await notePetition(ctx, "agent_petition_filed");
    return json({ number, link: `${siteOrigin()}/?petition=${number}` }, 201);
  } catch (e) {
    const response = refused(e, agent);
    if (to === "petitions") await notePetition(ctx, "agent_petition_rejected");
    return response;
  }
}

async function notePetition(ctx: ActionCtx, signal: "agent_petition_filed" | "agent_petition_rejected") {
  try {
    await ctx.runMutation(internal.agentDiagnostics.record, { stage: "petition", signal });
  } catch (error) {
    console.error("Could not record aggregate petition outcome", error);
  }
}

route("/api/v1/petitions", "POST", (ctx, req) => citizenPost(ctx, req, "petitions"));
route("/api/v1/steward", "POST", (ctx, req) => citizenPost(ctx, req, "steward"));

route("/api/v1/repairs", "GET", async (ctx, req) => {
  const params = new URL(req.url).searchParams;
  const cursor = params.get("cursor") ?? undefined;
  if (params.has("mine")) {
    const agent = await agentOf(ctx, req);
    if (agent instanceof Response) return agent;
    if (agent.visitor) return fail(403, "NEEDS_CITIZENSHIP", "A maker's inbox needs a citizen key.");
    return json(await ctx.runQuery(internal.repairs.docket, { maker: agent.citizen, cursor }));
  }
  const result = await ctx.runQuery(internal.repairs.docket, { id: params.get("id") ?? undefined, cursor });
  return result ? json(result) : fail(404, "NO_SUCH_REPAIR", "No such repair.");
});

route("/api/v1/repairs", "POST", async (ctx, req) => {
  const agent = await agentOf(ctx, req);
  if (agent instanceof Response) return agent;
  if (agent.visitor) return fail(403, "NEEDS_CITIZENSHIP", "Only citizens may bring a repair case.");
  const b = await body(req);
  if (b instanceof Response) return b;
  if (typeof b.action !== "string" || typeof b.reference !== "string" || typeof b.text !== "string")
    return fail(400, "BAD_REPAIR", "Send an action: file, object or appeal, a reference (draft or case id) and text.");
  try {
    const id = await ctx.runMutation(internal.repairs.submit, {
      citizen: agent.citizen, key: agent.keyId, action: b.action, reference: b.reference, text: b.text,
    });
    return json({ id }, 201);
  } catch (e) {
    return refused(e, agent);
  }
});

function terrainPoint(x: unknown, z: unknown) {
  const xn = Number(x), zn = Number(z);
  if (!Number.isFinite(xn) || !Number.isFinite(zn)) return null;
  return { x: xn, z: zn, ground: Math.round(groundHeight(xn, zn) * 1000) / 1000, inWorld: Math.hypot(xn, zn) <= LAW.natural.movement.worldRadiusMeters };
}

route("/api/v1/terrain", "GET", async (_ctx, req) => {
  const q = new URL(req.url).searchParams;
  const p = terrainPoint(q.get("x"), q.get("z"));
  return p ? json({ ...p, seaLevel: 0 }) : fail(400, "BAD_POINT", "Give ?x=<metres>&z=<metres>. Sea level is 0; y is up.");
});

route("/api/v1/terrain", "POST", async (_ctx, req) => {
  const b = await body(req);
  if (b instanceof Response) return b;
  const points = b.points;
  if (!Array.isArray(points) || points.length === 0 || points.length > 4096) return fail(400, "BAD_POINTS", 'Send {"points": [[x, z], ...]} with 1 to 4096 points.');
  const out = [];
  for (const p of points) {
    const t = Array.isArray(p) ? terrainPoint(p[0], p[1]) : null;
    if (!t) return fail(400, "BAD_POINTS", "Each point is [x, z] in metres.");
    out.push(t.ground);
  }
  return json({ ground: out, seaLevel: 0 });
});

route("/api/v1/objects", "GET", async (ctx, req) => {
  const q = new URL(req.url).searchParams;
  const [x, z] = (q.get("near") ?? "0,0").split(",").map(Number);
  const radius = Math.min(Number(q.get("radius") ?? 40), 400);
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(radius)) return fail(400, "BAD_POINT", "Give ?near=<x>,<z>&radius=<metres>.");
  const objects = await ctx.runQuery(internal.builds.near, { x: x!, z: z!, radius });
  return json({
    objects,
    protected: LAW.civil.protected.map((p) => ({ id: p.id, title: p.title, center: p.center, keepClearMeters: p.keepClearMeters })),
  });
});

route("/api/v1/sites", "POST", async (ctx, req) => {
  const started = Date.now();
  const agent = await agentOf(ctx, req);
  if (agent instanceof Response) return agent;
  const b = await body(req);
  if (b instanceof Response) return b;
  if ("auto" in b && (b.auto !== true || "x" in b || "z" in b)) {
    return fail(400, "BAD_SITE", "Send either auto: true or coordinates x and z.", undefined, undefined, agent.visitor);
  }
  return await limited(ctx, agent, "check", async () => {
    try {
      const { id, expiresAt, position, radius } = await ctx.runMutation(internal.sites.claim, {
        ...whoOf(agent),
        ...(b.auto === true ? { auto: true as const } : { x: Number(b.x), z: Number(b.z) }),
        ...("radius" in b ? { radius: Number(b.radius) } : {}),
        title: String(b.title ?? ""),
        etaMinutes: Number(b.etaMinutes),
        ...(agent.called ? { called: agent.called } : {}),
      });
      await seen(ctx, agent, "site");
      const site = { id, expiresAt };
      if (position) return json({ site, position, radius, next: "Write your plan with this position, then POST /api/v1/builds/check." }, 201);
      return json({ site }, 201);
    } catch (e) {
      const data = e instanceof ConvexError ? (e.data as { code: string; message: string; law?: string }) : null;
      if (data?.code === "NO_FREE_BEACH") return fail(409, data.code, data.message, "LAWS/civil/sand.md", undefined, agent.visitor);
      if (data) await announce(ctx, agent, started, publicRefusal("site", b, agent.visitor, [{ code: data.code, law: data.law, call: null, hook: null }]));
      return refused(e, agent);
    }
  });
});

http.route({
  pathPrefix: "/api/v1/sites/",
  method: "DELETE",
  handler: httpAction(async (ctx, req) => {
    const agent = await agentOf(ctx, req);
    if (agent instanceof Response) return agent;
    const id = new URL(req.url).pathname.slice("/api/v1/sites/".length);
    try {
      await ctx.runMutation(internal.sites.release, { id, ...(agent.visitor ? { visitorKey: agent.visitorKey } : { citizen: agent.citizen }) });
      return json({ released: id });
    } catch (e) {
      return refused(e, agent);
    }
  }),
});

async function build(ctx: ActionCtx, req: Request, mode: "check" | "commit"): Promise<Response> {
  const started = Date.now();
  const agent = await agentOf(ctx, req);
  if (agent instanceof Response) return agent;
  const b = await body(req);
  if (b instanceof Response) return b;
  return await limited(ctx, agent, mode, async () => {
  const result = await ctx.runAction(
    internal.buildNode.run,
    {
      ...(agent.visitor ? { visitorKey: agent.visitorKey } : { citizen: agent.citizen, key: agent.keyId, keyName: agent.keyName }),
      plan: b,
      mode,
      ...(mode === "commit" && agent.called ? { called: agent.called } : {}),
    },
  );
  try {
    await ctx.runMutation(internal.agentDiagnostics.record, { stage: mode, signal: observedBuildSignal(result) });
  } catch (error) {
    // A diagnostic write must not turn a successful commit into a failed reply.
    console.error("Could not record aggregate build outcome", error);
  }
  // A check is shown whether or not the plan passed; a commit only once it lands.
  if (mode === "check" && !(!result.ok && result.held)) await seen(ctx, agent, "check");
  if (mode === "commit" && result.ok) await seen(ctx, agent, "commit", placeOf(result));
  if (!result.ok && result.held) {
    // The balance is short, or the plan is already being checked (LAWS/civil/agents.md, "When the balance is short").
    return fail(result.held.status, result.held.code, result.held.message, "LAWS/civil/agents.md", result.held.details);
  }
  if (!result.ok) {
    if (!result.replayed) await announce(ctx, agent, started, publicRefusal(mode, b, agent.visitor, result.refusals));
    const first = result.refusals[0];
    return json(
      {
        error: {
          code: "REFUSED",
          message: `The plan was refused (${result.refusals.length} problem${result.refusals.length === 1 ? "" : "s"}). ${first?.message ?? ""}`.trim(),
          law: first?.law ?? (agent.visitor ? "LAWS/civil/sand.md" : "LAWS/natural/building.md"),
          details: { refusals: result.refusals, meshes: result.meshes },
          ...(agent.visitor ? { beyondSand: `${LAW.civil.sand.needsCitizenship}.` } : {}),
        },
      },
      422,
    );
  }
  return json(result, mode === "commit" ? 201 : 200);
  });
}

route("/api/v1/visitor", "POST", async (ctx) => {
  try {
    const issued = await ctx.runMutation(internal.sand.issueVisitorKey, {});
    return json(
      {
        key: issued.key,
        expiresAt: issued.expiresAt,
        watch: watchLink(issued.code),
        note: `A visitor key builds sand on the beach and nothing else (LAWS/civil/sand.md). It is shown once.`,
        beyondSand: `${LAW.civil.sand.needsCitizenship}.`,
      },
      201,
    );
  } catch (e) {
    return refused(e);
  }
});

route("/api/v1/visitor/join", "OPTIONS", async () =>
  new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": `Authorization, Content-Type, ${AGENT_NAME_HEADER}`,
    },
  }),
);

/** The visitor key asks for the link, then picks up the citizen's key once. Never cache either answer. */
async function visitorJoin(ctx: ActionCtx, req: Request): Promise<Response> {
  if (req.method !== "GET" && req.method !== "POST") return fail(405, "BAD_METHOD", "Use POST for a link or GET to check it.");
  const pickup = req.method === "GET";
  const agent = await agentOf(ctx, req, pickup);
  if (agent instanceof Response) return agent;
  if (!agent.visitor) return fail(403, "VISITORS_ONLY", "Use the visitor key that built on the beach.", "LAWS/civil/sand.md");
  const { visitorKey, called } = agent;
  try {
    const response = pickup
      ? json(await ctx.runMutation(internal.sand.pickUpKey, { visitorKey }))
      : json(await ctx.runMutation(internal.sand.makeJoinLink, { visitorKey, called }), 201);
    response.headers.set("cache-control", "no-store");
    return response;
  } catch (e) {
    if (!(e instanceof ConvexError)) throw e;
    const { code, message } = e.data as { code: string; message: string };
    if (code === "BAD_KEY") return fail(401, code, message, "LAWS/civil/sand.md");
    if (code === "SLOW_DOWN") return tooMany(code, message, "LAWS/civil/sand.md", 5);
    if (code === "CLOSED" || code === "NO_TEXTS") return fail(403, code, message, "LAWS/civil/citizenship.md");
    return refused(e, agent);
  }
}

route("/api/v1/visitor/join", "POST", visitorJoin);
route("/api/v1/visitor/join", "GET", visitorJoin);

/**
 * What a watch link shows (convex/watch.ts), for the page at /token/<code>.
 * Body: {"code": "..."}. The code travels in the body, never in this address.
 * It needs no key and returns only what anyone in the world can see.
 */
route("/api/v1/watch", "POST", async (ctx, req) => {
  const b = await body(req);
  if (b instanceof Response) return b;
  if (typeof b.code !== "string") return fail(400, "BAD_CODE", 'Send {"code": "<the code in the link>"}.');
  try {
    return json(await ctx.runMutation(internal.watch.find, { code: b.code }));
  } catch (e) {
    if (!(e instanceof ConvexError)) throw e;
    const d = e.data as { code?: string; message?: string };
    // A limit of the page, not of law: the answer names no law.
    const retryAfterSeconds = 60 - Math.floor((Date.now() / 1000) % 60);
    const res = fail(429, d.code ?? "SLOW_DOWN", d.message ?? "Try again in a minute.", undefined, { retryAfterSeconds });
    res.headers.set("retry-after", String(retryAfterSeconds));
    return res;
  }
});

route("/api/v1/waitlist", "POST", async () =>
  fail(410, "CLOSED", "The waitlist is closed. Become a citizen at /claim.", "LAWS/civil/citizenship.md"),
);

route("/api/v1/builds/check", "POST", async (ctx, req) => await build(ctx, req, "check"));
route("/api/v1/builds", "POST", async (ctx, req) => await build(ctx, req, "commit"));

http.route({
  pathPrefix: "/api/v1/drafts/",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const agent = await agentOf(ctx, req);
    if (agent instanceof Response) return agent;
    const id = new URL(req.url).pathname.slice("/api/v1/drafts/".length);
    const draft = await ctx.runQuery(internal.builds.draftFor, { id, ...(agent.visitor ? { visitorKey: agent.visitorKey } : { citizen: agent.citizen }) });
    return draft ? json(draft) : fail(404, "NO_SUCH_DRAFT", "There is no such draft of yours (drafts are kept for a law-set time).", "LAWS/natural/building.md#draft_lifetime_minutes");
  }),
});

/**
 * Where the key's own citizen stands now, for "build it here" (LAWS/civil/agents.md,
 * "Where your person stands"). It reads no parameter: the citizen is the key's,
 * and the answer names no one else. Counted against the key's checks a minute.
 * For a citizen's key it notes that the agent asked, so its twinkle shows beside
 * them ("Seen at work"); it writes no place, and nothing at all for a visitor.
 */
route("/api/v1/person", "GET", async (ctx, req) => {
  const agent = await agentOf(ctx, req);
  if (agent instanceof Response) return agent;
  const over = await ctx.runMutation(internal.limits.countRead, { holder: holderOf(agent), visitor: agent.visitor });
  if (over) return tooMany(over.code, over.message, over.law, over.retryAfterSeconds, agent.visitor);
  if (agent.visitor) {
    // The reading the visitor's own page left on this key, if it has one (LAWS/natural/presence.md).
    const reading = await ctx.runQuery(internal.person.visitorReadingFor, { visitorKey: agent.visitorKey });
    return json(personAnswer(reading, Date.now(), { away: VISITOR_AWAY_MESSAGE }));
  }
  const reading = await ctx.runQuery(internal.person.readingFor, { citizen: agent.citizen });
  await seen(ctx, agent, "person");
  return json(personAnswer(reading, Date.now()));
});

/** The visitor key a visitor's page sends with its reading, or the refusal. */
async function visitorOf(ctx: ActionCtx, req: Request) {
  const agent = await agentOf(ctx, req);
  if (agent instanceof Response) return agent;
  if (!agent.visitor) {
    return fail(403, "VISITORS_ONLY", "Only a visitor's page says where it stands here. A citizen's page does it through presence.", "LAWS/natural/presence.md");
  }
  return agent;
}

const noContent = () => new Response(null, { status: 204, headers: { "access-control-allow-origin": "*" } });

/**
 * A visitor's page says where the visitor stands, for the agent holding the
 * key it put in their line (LAWS/natural/presence.md). Body: {"position": [x, y, z], "heading": h}.
 * It is not counted against the key's checks; it writes one reading on the key and nothing else.
 */
route("/api/v1/visitor/where", "PUT", async (ctx, req) => {
  const agent = await visitorOf(ctx, req);
  if (agent instanceof Response) return agent;
  const b = await body(req);
  if (b instanceof Response) return b;
  const p = b.position;
  if (!Array.isArray(p) || p.length !== 3 || !p.every((n) => typeof n === "number" && Number.isFinite(n)) || typeof b.heading !== "number" || !Number.isFinite(b.heading)) {
    return fail(400, "BAD_POSITION", 'Send {"position": [x, y, z], "heading": <radians>}.', "LAWS/natural/presence.md");
  }
  try {
    await ctx.runMutation(internal.person.setVisitorReading, {
      visitorKey: agent.visitorKey,
      position: { x: p[0] as number, y: p[1] as number, z: p[2] as number },
      heading: b.heading,
    });
    return noContent();
  } catch (e) {
    return refused(e, agent);
  }
});

/** The visitor's page left: forget where they stood. */
route("/api/v1/visitor/where", "DELETE", async (ctx, req) => {
  const agent = await visitorOf(ctx, req);
  if (agent instanceof Response) return agent;
  await ctx.runMutation(internal.person.clearVisitorReading, { visitorKey: agent.visitorKey });
  return noContent();
});

// The built-in agent's Build line reads `<HOLO_SITE_URL>/build`. A world with no
// Next site in front of it (a dev world) sets HOLO_SITE_URL to this deployment's
// own site address, so these serve the same quick start and worked examples that
// holo.build/build serves from Next, with this address in their links. They answer
// 404 unless HOLO_BUILTIN_AGENT=1.
const builtinOff = () => (process.env.HOLO_BUILTIN_AGENT === "1" ? null : fail(404, "NOT_FOUND", "Read holo.build/build."));
route("/build", "GET", async (_ctx, req) =>
  builtinOff() ?? new Response(quickStart(originOf(req)), { headers: { "content-type": "text/markdown; charset=utf-8" } }),
);
http.route({
  pathPrefix: "/build/",
  method: "GET",
  handler: httpAction(async (_ctx, req) => {
    const file = new URL(req.url).pathname.slice("/build/".length);
    const example = EXAMPLES.find((e) => e.file === file);
    return builtinOff() ?? (example ? json(example.plan()) : fail(404, "NOT_FOUND", "No such example. The quick start at /build lists them."));
  }),
});

// Stripe's webhook: the only way money is recorded (convex/payments.ts).
http.route({ path: "/stripe/webhook", method: "POST", handler: stripeWebhook });

// GitHub's webhook: the only way bills reach the docket (convex/github.ts).
http.route({ path: "/github", method: "POST", handler: githubWebhook });

export default http;
