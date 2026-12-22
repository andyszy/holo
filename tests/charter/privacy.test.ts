// @vitest-environment node
/**
 * Charter, article 2.5: nothing shared as private is later exposed; and 1.3: a
 * thing taken down stays hidden. Tried from every door at once: the world is
 * filled with one of each private thing and one of each taken-down thing, each
 * carrying a mark, and then every public query and every public HTTP GET is
 * asked as a visitor, as another citizen and as the owner. A mark may show
 * only to those it belongs to. The owner's view is checked too, so the sweep
 * cannot pass by showing nothing at all.
 *
 * A new public query must be added to ARGS below before this passes. A query
 * that reads one thing by its id (world.record, conversations.earlier) is
 * asked about every planted thing in turn.
 *
 * Bea has two conversations with the steward, one ended and one open (LAWS/civil/steward.md:
 * "private to the citizen who had it"). Their words show to bea and to no one
 * else: not to andy, who is the sovereign and another citizen, and not to a visitor.
 */
import { afterAll, beforeAll, expect, test, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { signWebhook } from "../../convex/stripe";
import { groundHeight } from "../../src/hooks/terrain";
import { sessionIdentity, type World, world } from "../setup";
import { serverSources } from "./source";

const WEBHOOK_SECRET = "whsec_test_charter_privacy_0123456789";

/** What the fixture planted, by id: the draft, and every object and event made (private, citizens-only, taken down, standing). */
interface Planted {
  draft: string;
  things: string[];
  /** Bea's two conversations with the steward. */
  conversations: string[];
}

/** Arguments for every public query: one set, or several to ask in turn. */
const ARGS: Record<string, (ids: Planted) => Record<string, unknown> | Record<string, unknown>[]> = {
  "acts.reviewGate": () => ({}),
  "messages.alert": () => ({ account: "bea" }),
  "messages.inbox": () => ({ account: "bea" }),
  "messages.thread": () => ({ account: "bea", peer: "andy" }),
  "agents.list": () => ({}),
  "bills.forPetition": () => ({ number: 1 }),
  "auth.isAuthenticated": () => ({}),
  "beings.atWork": () => ({}),
  "beings.sky": () => ({}),
  "beings.mine": () => ({}),
  "billing.transactions": () => ({ limit: 500 }),
  "builds.draft": ({ draft }) => ({ id: draft }),
  // Off in this sweep (no flag): it answers { enabled: false } and nothing else.
  "builtinAgent.state": () => ({}),
  "checks.mine": () => ({}),
  "chat.list": () => ({ channel: "general" }),
  "chat.mentions": () => ({}),
  "citizens.list": () => ({}),
  "citizens.population": () => ({}),
  "citizens.whoAmI": () => ({}),
  "repairs.notices": () => ({ mine: false, paginationOpts: { numItems: 10, cursor: null } }),
  "clock.state": () => ({ reality: "main" }),
  "conversations.earlier": ({ conversations }) => conversations.map((id) => ({ id })),
  "conversations.mine": () => ({}),
  "invites.mine": () => ({}),
  "invites.myGift": () => ({}),
  "log.page": () => ({ reality: "main", paginationOpts: { numItems: 100, cursor: null } }),
  "office.status": () => ({}),
  "payments.account": () => ({}),
  "payments.books": () => ({}),
  "petitions.docket": () => ({ paginationOpts: { numItems: 100, cursor: null } }),
  "petitions.one": () => ({ number: 1 }),
  "phone.available": () => ({}),
  "phone.mine": () => ({}),
  "presence.here": () => ({ reality: "main" }),
  "share.find": () => Array.from({ length: 80 }, (_, i) => ({ ref: String(i + 1) })),
  "sites.live": () => ({ reality: "main" }),
  "sites.recentRefusals": () => ({}),
  "takedowns.builds": () => ({}),
  // Only a number: how many visitors' pages spoke since then (LAWS/natural/presence.md).
  "visitors.count": () => ({ since: 0 }),
  "visitors.here": () => ({ since: 0 }),
  "world.objects": () => ({ reality: "main" }),
  "world.record": ({ draft, things }) => [draft, ...things].map((id) => ({ id })),
};

/** The public queries in convex/, as "module.name". */
async function publicQueries(): Promise<string[]> {
  const out: string[] = [];
  for (const { file } of serverSources()) {
    if (file.startsWith("authClaim/") || file.includes("config")) continue;
    const mod = (await import(/* @vite-ignore */ `../../convex/${file}`)) as Record<string, unknown>;
    for (const [name, fn] of Object.entries(mod)) {
      const flags = fn as { isPublic?: boolean; isQuery?: boolean };
      if (typeof fn === "function" && flags.isPublic && flags.isQuery) out.push(`${file.replace(/\.ts$/, "")}.${name}`);
    }
  }
  return out;
}

const CUP = `lathe("glaze", [[0, 0], [0.2, 0], [0.25, 0.1], [0.22, 0.4], [0, 0.4]], { segments: 24 });`;
const cupPlan = (name: string) => ({
  calls: [
    { hook: "mesh.fromRecipe", id: "cup", language: "js", source: CUP },
    { hook: "material.use", id: "g", starter: "glass" },
    { hook: "object.place", name, mesh: "cup", materials: { glaze: "g" }, position: [40, groundHeight(40, 40), 40] },
  ],
});

// Marks. Each is text that appears nowhere else.
const MARK = {
  privateObject: "Pangolin private note",
  citizensObject: "Axolotl citizens note",
  draftName: "Quokka draft",
  takenBuild: "Wombat build",
  takenPost: "Numbat post words",
  takenPetition: "Bilby petition words",
  hiddenBuild: "Kakapo unshown build",
  grantMemo: "Tapir gift memo",
  drawMemo: "Okapi draw memo",
  phoneHash: "c0ffee00".repeat(8),
  waitlist: "quoll.waitlist@example.com",
  customer: "cus_DugongPrivate",
  waitingPlan: "Wallaby waiting plan",
  waitingKey: "Bandicoot agent",
  // Bea's conversations with the steward: her words, the steward's replies, a draft petition and the cost.
  earlierAsk: "Echidna earlier question",
  earlierReply: "Echidna earlier reply",
  openAsk: "Platypus open question",
  openReply: "Platypus open reply",
  openDraft: "Platypus draft petition",
};

/** A test deployment as one viewer sees it. */
type Reader = Pick<World, "query" | "fetch">;

interface Fixture {
  t: World;
  andy: { id: Id<"citizens">; as: Reader };
  bea: { id: Id<"citizens">; as: Reader; key: string };
  draft: string;
  /** Every object and event planted, for the queries that read one thing by its id. */
  things: string[];
  conversations: string[];
  /** Secrets handed out once: never to be shown again, to anyone. */
  secrets: string[];
}

let fx: Fixture;

beforeAll(async () => {
  process.env.STRIPE_SECRET_KEY = "sk_test_charter_not_a_real_key";
  process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    String(input instanceof Request ? input.url : input).startsWith("https://api.stripe.com") ? Promise.reject(new Error("no network in tests")) : real(input, init),
  );

  const t = world();
  const secrets: string[] = [];
  // andy, the sovereign, by claim code.
  const { code: claimCode } = await t.mutation(internal.claim.mint, {});
  secrets.push(claimCode);
  const claimed = await t.mutation(api.claim.claim, { code: claimCode });
  if (claimed.status !== "complete") throw new Error("claim failed");
  const andy = { id: claimed.tokens.userId as Id<"citizens">, as: t.withIdentity(sessionIdentity(claimed.tokens.accessToken)) };

  // bea, by invite; and a second invite left open.
  const invite = await andy.as.mutation(api.invites.make, {});
  const open = await andy.as.mutation(api.invites.make, {});
  secrets.push(invite.code, open.code);
  const joined = await t.mutation(api.claim.redeemInvite, { code: invite.code, name: "bea" });
  if (joined.status !== "complete") throw new Error(`redeem failed: ${JSON.stringify(joined)}`);
  const beaAs = t.withIdentity(sessionIdentity(joined.tokens.accessToken));
  const beaKey = (await beaAs.mutation(api.agents.mint, { name: "bea's agent" })) as { key: string };
  const bea = { id: joined.tokens.userId as Id<"citizens">, as: beaAs, key: beaKey.key };
  secrets.push(beaKey.key);

  // andy's agent key, his phone number's hash, a private and a citizens-only thing.
  const andyKey = (await andy.as.mutation(api.agents.mint, { name: "andy's agent" })) as { id: Id<"agentKeys">; key: string };
  secrets.push(andyKey.key);
  const asAndy = { kind: "citizen" as const, id: andy.id };
  await t.mutation(internal.log.append, { reality: "main", author: asAndy, kind: "citizen.phone.set", payload: { hash: MARK.phoneHash }, visibility: "private" });
  const privatePlaced = await t.mutation(internal.log.append, {
    reality: "main",
    author: asAndy,
    kind: "object.placed",
    payload: { kind: "lamp", data: { note: MARK.privateObject }, position: { x: 100, y: 0, z: 100 } },
    visibility: "private",
  });
  const citizensPlaced = await t.mutation(internal.log.append, {
    reality: "main",
    author: asAndy,
    kind: "object.placed",
    payload: { kind: "lamp", data: { note: MARK.citizensObject }, position: { x: 110, y: 0, z: 100 } },
    visibility: "citizens",
  });

  // A build is always public: one for citizens only, or private, cannot be written even with the deploy key,
  // so nothing that lists builds (takedowns.builds, world.record, log.page) has a hidden build's names to show.
  for (const visibility of ["citizens", "private"] as const) {
    const hidden = { via: { kind: "server" }, site: null, objects: [{ kind: "place", name: MARK.hiddenBuild, handle: null, mesh: null, materials: null, position: [120, 5, 100], rotation: [0, 0, 0], scale: 1, instances: null, plaque: null }], removals: [], renderedTriangles: 0 };
    await expect(t.mutation(internal.log.append, { reality: "main", author: asAndy, kind: "build.committed", payload: hidden, visibility }), visibility).rejects.toThrow(/BAD_VISIBILITY/);
  }

  // Money: a gift, a draw, and a token pack bought through Stripe's webhook.
  await t.mutation(internal.tokens.grant, { name: "andy", usd: 1, memo: MARK.grantMemo });
  await t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 10, memo: MARK.drawMemo });
  const event = {
    id: "evt_test_privacy_1",
    type: "checkout.session.completed",
    livemode: false,
    data: {
      object: {
        id: "cs_test_privacy_1",
        object: "checkout.session",
        mode: "payment",
        payment_status: "paid",
        currency: "usd",
        amount_total: 500,
        client_reference_id: andy.id,
        customer: MARK.customer,
        payment_intent: "pi_test_privacy_1",
        metadata: { citizen: andy.id, holo_kind: "tokens", pack_usd: "5" },
      },
    },
  };
  const body = JSON.stringify(event);
  const at = Math.floor(Date.now() / 1000);
  const sig = await signWebhook(body, at, WEBHOOK_SECRET);
  const res = await t.fetch("/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "Stripe-Signature": `t=${at},v1=${sig}` }, body });
  expect(((await res.json()) as { message: string }).message).toBe("recorded tokens.purchased");

  // A plan from andy's agent waiting for balance (convex/checks.ts), named and keyed by marks.
  await t.run(async (ctx) => {
    const plan = await ctx.storage.store(new Blob([JSON.stringify(cupPlan(MARK.waitingPlan))], { type: "application/json" }));
    const now = Date.now();
    await ctx.db.insert("waitingChecks", {
      citizen: andy.id,
      key: andyKey.id,
      keyName: MARK.waitingKey,
      planHash: "privacy-sweep",
      plan,
      name: MARK.waitingPlan,
      createdAt: now,
      expiresAt: now + 3_600_000,
      state: "waiting",
    });
  });

  // The waitlist.
  await t.mutation(internal.waitlist.join, { email: MARK.waitlist });

  // A build, committed and then taken down; a post, taken down.
  const run = (plan: object, mode: "check" | "commit") =>
    t.action(internal.buildNode.run, { citizen: andy.id, key: andyKey.id, keyName: "andy's agent", plan, mode });
  await t.mutation(internal.sites.claim, { citizen: andy.id, key: andyKey.id, x: 40, z: 40, radius: 6, title: "A cup", etaMinutes: 10 });
  const taken = cupPlan(MARK.takenBuild);
  expect((await run(taken, "check")).ok).toBe(true);
  const committed = await run(taken, "commit");
  if (!committed.ok) throw new Error(JSON.stringify(committed.refusals));
  await t.mutation(internal.takedowns.takeDownFor, { target: committed.event!.id, reason: "A test of taking down." });
  await bea.as.mutation(api.chat.post, { channel: "general", text: MARK.takenPost });
  const post = (await t.run((ctx) => ctx.db.query("chatPosts").collect()))[0]!;
  await t.mutation(internal.takedowns.takeDownFor, { target: post.event, reason: "A test of taking down a post." });
  // A petition, Petition 1, taken down: its number, author and status stay on the docket, its words do not.
  await bea.as.mutation(api.petitions.file, { text: MARK.takenPetition });
  const petition = (await t.run((ctx) => ctx.db.query("petitions").collect()))[0]!;
  await t.mutation(internal.takedowns.takeDownFor, { target: petition.event, reason: "A test of taking down a petition." });
  const takenObjects = await t.run(async (ctx) => (await ctx.db.query("objects").collect()).filter((o) => o.createdBy === committed.event!.id).map((o) => o._id as string));
  expect(takenObjects.length).toBeGreaterThan(0);

  // A checked plan, never committed: a draft only andy may see.
  await t.mutation(internal.sites.claim, { citizen: andy.id, key: andyKey.id, x: 40, z: 40, radius: 6, title: "A cup", etaMinutes: 10 });
  const checked = await run(cupPlan(MARK.draftName), "check");
  if (!checked.ok || !checked.draft) throw new Error("check failed");

  // Bea's conversations with the steward: one she ended by starting another, and the open one. Planted as
  // rows, the way conversations.finish stores an answer, since the steward is out of office in tests.
  const conversations = await t.run(async (ctx) => {
    const now = Date.now();
    const turn = (conversation: Id<"conversations">, at: number, message: string, reply: string, draftPetition: string | null) =>
      ctx.db.insert("conversationTurns", {
        conversation,
        citizen: bea.id,
        at,
        message,
        reply,
        draftPetition,
        charterClauses: ["2.5"],
        lawFiles: ["LAWS/civil/steward.md"],
        model: "claude-fable-5-2",
        costMicros: 314_159,
      });
    const ended = await ctx.db.insert("conversations", { citizen: bea.id, startedAt: now - 60_000, endedAt: now - 30_000 });
    await turn(ended, now - 50_000, MARK.earlierAsk, MARK.earlierReply, null);
    const open = await ctx.db.insert("conversations", { citizen: bea.id, startedAt: now - 20_000 });
    await turn(open, now - 10_000, MARK.openAsk, MARK.openReply, MARK.openDraft);
    return [ended as string, open as string];
  });

  const events = await t.run(async (ctx) => (await ctx.db.query("events").collect()).map((e) => e._id as string));
  const things = [privatePlaced.made, citizensPlaced.made, ...takenObjects, post._id, petition._id, ...events].filter((x): x is string => typeof x === "string");
  fx = { t, andy, bea, draft: checked.draft.id, things: [...things, ...conversations], conversations, secrets };
}, 120_000);

afterAll(() => {
  vi.unstubAllGlobals();
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
});

/** Everything one viewer can read through every public door, as text. */
async function everything(as: Reader, agentKey: string | null): Promise<string> {
  const parts: string[] = [];
  for (const name of await publicQueries()) {
    const args = ARGS[name];
    expect(args, `add ${name} to the privacy sweep's ARGS`).toBeDefined();
    const [mod, fn] = name.split(".") as [string, string];
    const path = (api as unknown as Record<string, Record<string, unknown>>)[mod]?.[fn];
    expect(path, name).toBeDefined();
    const query = as.query as unknown as (ref: unknown, args: unknown) => Promise<unknown>;
    const asked = args!({ draft: fx.draft, things: fx.things, conversations: fx.conversations });
    for (const one of Array.isArray(asked) ? asked : [asked]) {
      const answer = await query.call(as, path, one).then(
        (v) => v,
        (e: unknown) => `error: ${String(e)}`,
      );
      if (name === "visitors.here") {
        expect(Array.isArray(answer), "visitor presence must be a public-only array").toBe(true);
        for (const row of answer as unknown[]) {
          expect(row).toMatchObject({
            publicId: expect.any(String),
            position: { x: expect.any(Number), y: expect.any(Number), z: expect.any(Number) },
            heading: expect.any(Number),
            at: expect.any(Number),
          });
          expect(Object.keys(row as object).sort()).toEqual(["at", "heading", "position", "publicId"]);
          expect(Object.keys((row as { position: object }).position).sort()).toEqual(["x", "y", "z"]);
        }
      }
      parts.push(`${name}(${JSON.stringify(one)}): ${JSON.stringify(answer)}`);
    }
  }
  const headers: Record<string, string> = agentKey ? { authorization: `Bearer ${agentKey}` } : {};
  for (const path of ["/api/v1/objects?near=0,0&radius=400", "/api/v1/laws", "/api/v1/guide", "/api/v1/terrain?x=40&z=40", `/api/v1/drafts/${fx.draft}`, "/api/v1/person", "/api/v1/petitions", "/api/v1/petitions/1"]) {
    const res = await fx.t.fetch(path, { headers });
    parts.push(`${path}: ${await res.text()}`);
  }
  return parts.join("\n");
}

/** Marks no one is ever shown again: secrets handed out once, a number's hash, the waitlist, Stripe's ids, and what was taken down. */
const neverShown = () => [...fx.secrets, MARK.phoneHash, MARK.waitlist, MARK.customer, MARK.takenBuild, MARK.takenPost, MARK.takenPetition, MARK.hiddenBuild];
/** Marks only their owner (andy) may see, or no one. */
const andysOnly = [MARK.privateObject, MARK.draftName, MARK.grantMemo, MARK.drawMemo, MARK.waitingPlan, MARK.waitingKey];
/** Marks only bea, who talked with the steward, may see. */
const beasOnly = [MARK.earlierAsk, MARK.earlierReply, MARK.openAsk, MARK.openReply, MARK.openDraft];

test("the sweep asks every public query, and only those", async () => {
  expect((await publicQueries()).sort()).toEqual(Object.keys(ARGS).sort());
});

test("a visitor sees nothing private, nothing for citizens only, and nothing taken down", async () => {
  const seen = await everything(fx.t, null);
  for (const mark of [...neverShown(), ...andysOnly, ...beasOnly, MARK.citizensObject]) expect(seen, mark).not.toContain(mark);
});

test("another citizen sees what is shown to citizens, and nothing private to andy or taken down", async () => {
  const seen = await everything(fx.bea.as, fx.bea.key);
  expect(seen).toContain(MARK.citizensObject);
  // Her own conversations with the steward, the open one (conversations.mine) and the ended one (conversations.earlier).
  for (const mark of beasOnly) expect(seen, mark).toContain(mark);
  for (const mark of [...neverShown(), ...andysOnly]) expect(seen, mark).not.toContain(mark);
});

test("andy sees his own private things, and still never a secret, a hash or what was taken down", async () => {
  const seen = await everything(fx.andy.as, null);
  expect(seen).toContain(MARK.privateObject);
  expect(seen).toContain(MARK.draftName);
  // His own transactions (billing.transactions) carry his gift's and his draw's memos.
  expect(seen).toContain(MARK.grantMemo);
  expect(seen).toContain(MARK.drawMemo);
  // His plan waiting for balance (checks.mine), and the check of his draft, charged to his balance.
  expect(seen).toContain(MARK.waitingPlan);
  expect(seen).toContain(MARK.waitingKey);
  expect(seen).toMatch(/"kind":"check","[^}]*"note":"Quokka draft"/);
  // The sovereign is shown no citizen's conversation with the steward.
  for (const mark of [...neverShown(), ...beasOnly]) expect(seen, mark).not.toContain(mark);
});

test("the gift a citizen arrived with shows only to them", async () => {
  const gift = (as: Reader) => (as.query as unknown as (ref: unknown, args: unknown) => Promise<unknown>).call(as, api.invites.myGift, {});
  expect(await gift(fx.bea.as)).toMatchObject({ from: "andy", micros: 5_000_000 });
  expect(await gift(fx.andy.as)).toBeNull();
  expect(await gift(fx.t)).toBeNull();
});
