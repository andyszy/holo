import { describe, expect, it, vi } from "vitest";

import {
  addEnvCredential,
  billableCostMicros,
  cancelTurn,
  costBudgetMicros,
  createSession,
  findSessions,
  createVault,
  deleteSession,
  deleteVault,
  estimateCostMicros,
  floorMicros,
  getSession,
  lineOf,
  listItems,
  redact,
  sendMessage,
  spendLimitCents,
  type SessionRequest,
} from "../convex/builtin";
import { LAW } from "../convex/law";
import { MICROS_PER_CENT, priceMicros } from "../src/law/money";
import { moneyLawFrom } from "../src/law/parse";

const apiKey = "sk-test-0000000000000000";
const secret = "holo_ak_testTESTtest0123";
const model = "gpt-6.3-astra";
const request: SessionRequest = {
  model,
  instructions: "Build on the island.",
  input: "Read holo.build/build/full.",
  vaultIds: ["vault_test"],
  allowedDomains: ["holo.build"],
  spendLimitCents: 300,
  idleExpiryMinutes: 30,
  metadata: { external_user_id: "citizen_test" },
};

const session = {
  id: "sess_test",
  object: "agent.session",
  created_at: 1797367538,
  last_active_at: 1797367590,
  status: "idle",
  spend_control: { limit: 300, consumed: 20 },
  required_actions: [],
  error: null,
  usage: {
    input_tokens: 60_727,
    input_tokens_details: { cached_tokens: 46_223 },
    output_tokens: 1007,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: 61_734,
  },
  agent: { model },
  environment: { type: "openai_hosted", container_size: "small", network: { access: "restricted", allowed_domains: ["holo.build"] } },
};
const usage = { inputTokens: 60_727, cachedTokens: 46_223, outputTokens: 1007 };

function api(reply: unknown, status = 200) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(JSON.stringify(reply), { status }));
  return { apiKey, fetch };
}

describe("the hosted Agents API", () => {
  it("starts a non-streaming session restricted to the named hosts", async () => {
    const o = api(session);
    expect(await createSession(o, request)).toMatchObject({ ok: true, value: { id: session.id } });
    expect(o.fetch).toHaveBeenCalledOnce();
    const [url, init] = o.fetch.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/agents/sessions");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      Authorization: `Bearer ${apiKey}`,
      "OpenAI-Beta": "agents=v1",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      agent: { model, instructions: request.instructions },
      environment: session.environment,
      vault_ids: ["vault_test"],
      input: request.input,
      spend_control: { limit: 300 },
      expires_after: { anchor: "last_active_at", minutes: 30 },
      metadata: request.metadata,
    });
  });

  it("can make a session with no input, which waits idle for its first message", async () => {
    const o = api(session);
    const inert = { ...request, input: undefined };
    expect(await createSession(o, inert)).toMatchObject({ ok: true, value: { id: session.id } });
    expect(JSON.parse(String(o.fetch.mock.calls[0]![1]?.body))).not.toHaveProperty("input");
  });

  it("finds sessions by their metadata, for a create whose reply was lost", async () => {
    const mine = { ...session, metadata: { holo_session: "abc" } };
    const o = api({ object: "list", data: [{ ...session, id: "sess_other", metadata: { holo_session: "xyz" } }, mine], has_more: false });
    // Only a session whose own metadata matches counts, whatever the list was filtered by.
    const found = await findSessions(o, { holo_session: "abc" });
    expect(found).toMatchObject({ ok: true, value: { sessions: [{ id: session.id, consumedCents: 20 }], unreadable: 0 } });
    expect(found.ok && found.value.sessions).toHaveLength(1);
    expect(o.fetch.mock.calls[0]![0]).toBe("https://api.openai.com/v1/agents/sessions?limit=20&order=desc&metadata%5Bholo_session%5D=abc");
    expect(await findSessions(api({ object: "list" }), { holo_session: "abc" })).toMatchObject({ ok: false, code: "BAD_RESPONSE" });
  });

  it("reads each entry of a lookup on its own, so one Holo cannot read neither hides a match nor passes for one (review 8, blocker 1)", async () => {
    const mine = { ...session, metadata: { holo_session: "abc" } };
    const broken = { id: "sess_broken", status: "idle", metadata: { holo_session: "xyz" } };
    // A bad entry for another session is skipped: the readable match and its count stand.
    expect(await findSessions(api({ object: "list", data: [mine, broken] }), { holo_session: "abc" }))
      .toMatchObject({ ok: true, value: { sessions: [{ id: session.id, consumedCents: 20 }], unreadable: 0 } });
    // A bad entry that claims this session's id is counted, so the lookup is not taken as clear.
    expect(await findSessions(api({ object: "list", data: [mine, { ...broken, metadata: { holo_session: "abc" } }] }), { holo_session: "abc" }))
      .toMatchObject({ ok: true, value: { sessions: [{ id: session.id }], unreadable: 1 } });
  });

  it("refuses invalid network, spending or expiry bounds before sending anything", async () => {
    const o = api(session);
    const invalid = [
      { allowedDomains: [] },
      { allowedDomains: Array(101).fill("holo.build") },
      ...["https://holo.build", "holo.build:443", "*.holo.build", "holo.build/build"].map((host) => ({ allowedDomains: [host] })),
      { spendLimitCents: 0 },
      { spendLimitCents: 1.1 },
      { spendLimitCents: Number.MAX_SAFE_INTEGER + 1 },
      { idleExpiryMinutes: 0 },
      { idleExpiryMinutes: 43_201 },
      { idleExpiryMinutes: 1.5 },
    ];
    for (const fields of invalid) {
      expect(await createSession(o, { ...request, ...fields })).toMatchObject({ ok: false, status: null, code: "BAD_REQUEST", retryable: false });
    }
    expect(o.fetch).not.toHaveBeenCalled();
  });

  it.each([400, 409, 429, 500])("reports HTTP %i and whether the caller may retry", async (status) => {
    const o = api({ error: { message: "Not available.", type: "test" } }, status);
    expect(await createSession(o, request)).toEqual({
      ok: false, status, code: `HTTP_${status}`, message: "Not available.", retryable: status !== 400,
    });
  });

  it("does not expose fetch exceptions and distinguishes a deadline from a network failure", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValueOnce(new Error(apiKey));
    const result = await createSession({ apiKey, fetch }, request);
    expect(result).toMatchObject({ ok: false, status: null, code: "NETWORK", retryable: true });
    expect(JSON.stringify(result)).not.toContain(apiKey);

    fetch.mockImplementationOnce((_url, init) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("Stopped.")));
    }));
    expect(await createSession({ apiKey, fetch, timeoutMs: 1 }, request)).toMatchObject({
      ok: false, status: null, code: "TIMEOUT", retryable: true,
    });
  });

  it("reads a session and its cumulative token and spend readings", async () => {
    const o = api(session);
    expect(await getSession(o, session.id)).toEqual({
      ok: true,
      value: {
        id: "sess_test", status: "idle", createdAt: 1797367538, lastActiveAt: 1797367590,
        usage, consumedCents: 20, limitCents: 300, error: null,
      },
    });
    expect(o.fetch).toHaveBeenCalledWith("https://api.openai.com/v1/agents/sessions/sess_test", expect.objectContaining({ method: "GET" }));
  });

  it("keeps missing or malformed readings distinct from zero and refuses an unidentifiable session", async () => {
    for (const reading of [null, undefined, { ...session.usage, input_tokens: "1" }]) {
      const o = api({ ...session, last_active_at: false, spend_control: { consumed: "20" }, usage: reading, error: { message: apiKey } });
      expect(await getSession(o, session.id)).toMatchObject({
        ok: true, value: { lastActiveAt: null, usage: null, consumedCents: null, limitCents: null, error: "[key]" },
      });
    }
    for (const malformed of [{ ...session, id: null }, { ...session, status: undefined }]) {
      expect(await getSession(api(malformed), session.id)).toMatchObject({ ok: false, code: "BAD_RESPONSE" });
    }
  });

  it("creates a vault at the configured origin with the external user id", async () => {
    const o = api({ id: "vault_test", object: "vault" });
    expect(await createVault({ ...o, baseUrl: "http://localhost:4321/" }, { name: "test", externalUserId: "citizen_test" }))
      .toEqual({ ok: true, value: { id: "vault_test" } });
    const [url, init] = o.fetch.mock.calls[0]!;
    expect(url).toBe("http://localhost:4321/v1/vaults");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ name: "test", metadata: { external_user_id: "citizen_test" } });
  });

  it("sends the credential only in the body and scrubs even echoed secrets from errors", async () => {
    const o = api({ error: { code: "INVALID", message: `Refused ${secret} for ${apiKey}` } }, 400);
    const credential = { name: "test", secretName: "HOLO_KEY", secretValue: secret, allowedHosts: ["holo.build"] };
    const result = await addEnvCredential(o, "vault_test", credential);
    expect(result).toMatchObject({ ok: false, code: "INVALID", message: "Refused [key] for [key]" });
    const [url, init] = o.fetch.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/vaults/vault_test/credentials");
    expect(init?.method).toBe("POST");
    expect(JSON.stringify(init?.headers)).not.toContain(secret);
    expect(JSON.parse(String(init?.body))).toEqual({
      name: "test",
      auth: {
        type: "environment_variable", secret_name: "HOLO_KEY", secret_value: secret,
        networking: { type: "limited", allowed_hosts: ["holo.build"] },
      },
    });
    o.fetch.mockRejectedValueOnce(new Error(`Failed to send ${secret}`));
    const failed = await addEnvCredential(o, "vault_test", credential);
    expect(failed).toMatchObject({ ok: false, code: "NETWORK" });
    expect(JSON.stringify(failed)).not.toContain(secret);
  });

  it("treats missing vaults and sessions as already gone, but not a busy session", async () => {
    const o = api({}, 404);
    const gone = { ok: true, value: { deleted: false } };
    expect(await deleteVault(o, "vault_test")).toEqual(gone);
    expect(await deleteSession(o, session.id)).toEqual(gone);
    expect(o.fetch).toHaveBeenCalledWith("https://api.openai.com/v1/vaults/vault_test", expect.objectContaining({ method: "DELETE" }));
    expect(o.fetch).toHaveBeenCalledWith("https://api.openai.com/v1/agents/sessions/sess_test", expect.objectContaining({ method: "DELETE" }));
    expect(await deleteSession(api({}, 409), session.id)).toMatchObject({ ok: false, retryable: true });
    expect(await deleteVault(api({ deleted: true }), "vault_test")).toEqual({ ok: true, value: { deleted: true } });
  });

  it("reads items oldest first and preserves the page cursor", async () => {
    const items = [{ type: "message", id: "msg_next" }];
    const o = api({ data: items, has_more: true, last_id: "msg_next" });
    expect(await listItems(o, session.id, { after: "msg_1+2", limit: 10 })).toEqual({
      ok: true, value: { items, hasMore: true, lastId: "msg_next" },
    });
    expect(o.fetch).toHaveBeenCalledWith(
      "https://api.openai.com/v1/agents/sessions/sess_test/items?order=asc&limit=10&after=msg_1%2B2",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("posts an idempotent message and a separate, also keyed, cancellation event", async () => {
    const o = api({ accepted: true });
    expect(await sendMessage(o, session.id, "Build.", "turn_test")).toEqual({ ok: true, value: {} });
    expect(await cancelTurn(o, session.id, "cancel_test")).toEqual({ ok: true, value: {} });
    expect(new Headers(o.fetch.mock.calls[1]![1]?.headers).get("Idempotency-Key")).toBe("cancel_test");
    for (const [url, init] of o.fetch.mock.calls) {
      expect(url).toBe("https://api.openai.com/v1/agents/sessions/sess_test/events");
      expect(init?.method).toBe("POST");
    }
    const message = o.fetch.mock.calls[0]![1];
    expect(new Headers(message?.headers).get("Idempotency-Key")).toBe("turn_test");
    expect(JSON.parse(String(message?.body))).toEqual({
      events: [{ type: "agent.session.input.message", input: [{ role: "user", content: [{ type: "input_text", text: "Build." }] }] }],
    });
    expect(JSON.parse(String(o.fetch.mock.calls[1]![1]?.body))).toEqual({ events: [{ type: "agent.session.input.cancel" }] });
  });
});

describe("the session meter", () => {
  it("prices the reported usage and the five-minute minimum", () => {
    // (60,727 - 46,223) * 10 + 46,223 * 0.40 + 1,007 * 40 + 5 * 1,500 = 211,309.2 micros.
    const estimate = estimateCostMicros(model, usage, 1);
    expect(estimate).toBe(211_310);
    // The exact difference is 1.131 cents. At OpenAI's whole-cent precision it is one cent.
    expect(Math.floor(estimate / MICROS_PER_CENT) - session.spend_control.consumed).toBe(1);
    expect(estimateCostMicros(model, usage, 5.1)).toBe(212_810);
    expect(() => estimateCostMicros("unknown", usage, 1)).toThrow();
  });

  it("uses short rates even for a large cumulative reading and never subtracts excess cached tokens", () => {
    expect(estimateCostMicros(model, { inputTokens: 300_000, cachedTokens: 0, outputTokens: 1 }, 5)).toBe(3_007_540);
    expect(estimateCostMicros(model, { inputTokens: 0, cachedTokens: 1, outputTokens: 0 }, 5)).toBe(7501);
  });

  it("charges up to OpenAI's confirmed count and nothing for a reading without one", () => {
    expect(billableCostMicros({ consumedCents: 20 })).toBe(200_000);
    expect(billableCostMicros({ consumedCents: 25 })).toBe(250_000);
    // The estimate is never charged, however high.
    expect(billableCostMicros({ consumedCents: null })).toBe(0);
    expect(billableCostMicros({})).toBe(0);
  });

  it("rounds the floor once and refuses an invalid one", () => {
    expect(floorMicros(0.25)).toBe(250_000);
    expect(floorMicros(5)).toBe(5_000_000);
    for (const floor of [NaN, Infinity, -1, 0, 5.01]) expect(() => floorMicros(floor)).toThrow();
  });

  it("finds the last affordable micro-dollar and leaves a margin on the API limit", () => {
    for (const balance of [1, 2, 13, 99, 10_000, 23_456, 130_000, 1_000_000, 3_900_000, 49_999_999, 50_000_000]) {
      const budget = costBudgetMicros(balance, 0.30);
      expect(priceMicros(budget, 0.30)).toBeLessThanOrEqual(balance);
      expect(priceMicros(budget + 1, 0.30)).toBeGreaterThan(balance);
      const limit = spendLimitCents(balance, 0.30);
      expect(limit).toBeGreaterThanOrEqual(1);
      if (limit > 1) expect(limit * MICROS_PER_CENT).toBeLessThanOrEqual(budget * 0.95);
    }
    expect(spendLimitCents(3_900_000, 0.30)).toBe(285);
  });

});

describe("the chat relay", () => {
  const command = {
    type: "command_execution", id: "cmd_test", status: "completed",
    command: `/bin/bash -lc 'curl -s https://holo.build/api/v1/person -H "Authorization: Bearer $HOLO_KEY"'`,
    output: '401\n{"error":{"code":"BAD_KEY"}}', exit_code: 0, duration_ms: 1309,
  };

  it("joins message parts and distinguishes commentary from the final answer", () => {
    const agent = {
      type: "message", id: "msg_test", role: "assistant", phase: "commentary", status: "completed",
      content: [{ type: "output_text", text: "Waiting for " }, { type: "output_text", text: "the sandbox." }],
    };
    expect(lineOf(agent)).toEqual({ itemId: "msg_test", role: "agent", text: "Waiting for the sandbox.", final: false });
    expect(lineOf({ ...agent, phase: "final_answer" })?.final).toBe(true);
    expect(lineOf({ type: "message", id: "msg_user", role: "user", content: [{ type: "input_text", text: request.input }] }))
      .toEqual({ itemId: "msg_user", role: "person", text: request.input, final: false });
  });

  it("unwraps completed work and shows the tail and exit code of failed work", () => {
    expect(lineOf(command)).toEqual({
      itemId: "cmd_test", role: "work", final: false,
      text: `curl -s https://holo.build/api/v1/person -H "Authorization: Bearer $HOLO_KEY"`,
    });
    // No command's answer is kept, however the agent read where its citizen stands (review 8, S2): a script, then a display.
    const position = '{"here":true,"position":[12.5,0,-3.25],"heading":1.2}';
    for (const indirect of [{ command: "node where.js", output: position }, { command: "cat /tmp/here.json", output: position }]) {
      expect(lineOf({ ...command, ...indirect })!.text).toBe(indirect.command);
    }
    expect(lineOf({ ...command, command: "build", status: "failed", output: `old${position}`, exit_code: 2 })?.text).toBe("build\nexit 2");
    expect(lineOf({ ...command, status: "in_progress" })).toBeNull();
    expect(lineOf({ type: "unknown", id: "other" })).toBeNull();
  });

  it("masks keys, placeholders and bearer tokens, but leaves the literal variable alone", () => {
    expect(redact(`${secret} holo_vk_test-0123 __OPENAI_TEST_123 ${apiKey}`)).toBe("holo_ak_•••• holo_vk_•••• [key] sk-••••");
    expect(redact(`Authorization: Bearer ${secret}`)).toBe("Authorization: Bearer [key]");
    expect(redact("Authorization: Bearer other.token")).toBe("Authorization: Bearer [key]");
    expect(redact("Authorization: Bearer $HOLO_KEY")).toBe("Authorization: Bearer $HOLO_KEY");
  });

  it("redacts before cropping either end of a line", () => {
    const content = [{ type: "input_text", text: `${secret} ${"x".repeat(9000)}` }];
    const line = lineOf({ type: "message", id: "msg_test", role: "user", content });
    expect(line?.text).toHaveLength(8000);
    expect(line?.text.startsWith("holo_ak_•••• ")).toBe(true);
    const work = lineOf({ ...command, command: `echo ${secret} ${"x".repeat(9000)}`, output: secret });
    expect(work?.text).not.toContain("testTESTtest0123");
    expect(work?.text).toHaveLength(8000);
    expect(work?.text.startsWith("echo holo_ak_•••• ")).toBe(true);
  });
});

describe("the floor in the law", () => {
  const money = { dues_usd_per_month: 1, token_surcharge: 0.3, reserve_share: 0.1, token_packs_usd: [5], check_usd_per_second: 0.0001 };
  it("is 25 cents in LAWS/civil/money.md, and the law refuses no floor, a floor of nothing or one above $5", () => {
    expect(LAW.civil.money.builtinAgentFloorUsd).toBe(0.25);
    expect(moneyLawFrom({ ...money, builtin_agent_floor_usd: 0.25 }).builtinAgentFloorUsd).toBe(0.25);
    for (const bad of [undefined, 0, -1, 5.5, "0.25"]) expect(() => moneyLawFrom({ ...money, builtin_agent_floor_usd: bad })).toThrow(/builtin_agent_floor_usd/);
  });
});
