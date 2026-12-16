/** The hosted Agents API. The caller owns retries, the vault's lifetime and the session's balance. */
import { redact } from "./relay";

export interface AgentsApiOptions {
  apiKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export type ApiResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: number | null; code: string; message: string; retryable: boolean };

export interface SessionRequest {
  model: string;
  instructions: string;
  /** Left out, the session starts idle and does no work until a message arrives (non-streaming hosted sessions only). */
  input?: string;
  vaultIds: string[];
  allowedDomains: string[];
  spendLimitCents: number;
  idleExpiryMinutes: number;
  metadata: Record<string, string>;
  containerSize?: "small" | "medium" | "large";
}

export interface Usage {
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
}

export interface SessionView {
  id: string;
  status: string;
  /** Unix seconds, like lastActiveAt. */
  createdAt: number;
  lastActiveAt: number | null;
  usage: Usage | null;
  consumedCents: number | null;
  limitCents: number | null;
  error: string | null;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function readUsage(raw: unknown): Usage | null {
  if (!record(raw)) return null;
  const inputTokens = count(raw.input_tokens);
  const cachedTokens = record(raw.input_tokens_details) ? count(raw.input_tokens_details.cached_tokens) : null;
  const outputTokens = count(raw.output_tokens);
  if (inputTokens === null || cachedTokens === null || outputTokens === null) return null;
  return { inputTokens, cachedTokens, outputTokens };
}

function readSession(raw: unknown, clean: (text: string) => string): SessionView | null {
  if (!record(raw) || typeof raw.id !== "string" || !raw.id || typeof raw.status !== "string" || !raw.status) return null;
  const createdAt = count(raw.created_at);
  if (createdAt === null) return null;
  const spend = record(raw.spend_control) ? raw.spend_control : null;
  return {
    id: raw.id,
    status: raw.status,
    createdAt,
    lastActiveAt: count(raw.last_active_at),
    usage: readUsage(raw.usage),
    consumedCents: count(spend?.consumed),
    limitCents: count(spend?.limit),
    error: record(raw.error) && typeof raw.error.message === "string" ? clean(raw.error.message) : null,
  };
}

function fail(status: number | null, code: string, message: string, retryable = false): ApiResult<never> {
  return { ok: false, status, code, message, retryable };
}

/** Keep the deadline through the body read. Neither a fetch exception nor a raw error body is safe to forward. */
async function request<T>(
  o: AgentsApiOptions,
  method: "GET" | "POST" | "DELETE",
  path: string,
  read: (raw: unknown, clean: (text: string) => string) => T | null,
  options: { body?: unknown; idempotencyKey?: string; secretValue?: string } = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { Authorization: `Bearer ${o.apiKey}`, "OpenAI-Beta": "agents=v1" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.idempotencyKey !== undefined) headers["Idempotency-Key"] = options.idempotencyKey;
  const base = (o.baseUrl ?? "https://api.openai.com").replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), o.timeoutMs ?? 30_000);
  let res: Response;
  let text: string;
  try {
    res = await (o.fetch ?? fetch)(base + path, {
      method,
      headers,
      body: JSON.stringify(options.body),
      signal: controller.signal,
    });
    text = await res.text();
  } catch (e) {
    const timeout = controller.signal.aborted || (record(e) && (e.name === "AbortError" || e.name === "TimeoutError"));
    return timeout
      ? fail(null, "TIMEOUT", "The Agents API did not answer in time.", true)
      : fail(null, "NETWORK", "The request to the Agents API failed.", true);
  } finally {
    clearTimeout(timer);
  }

  function clean(message: string): string {
    for (const secret of [options.secretValue, o.apiKey]) {
      if (secret) message = message.replaceAll(secret, "[key]");
    }
    return redact(message);
  }

  let raw: unknown = null;
  if (text) {
    try {
      raw = JSON.parse(text);
    } catch {
      if (res.ok) return fail(res.status, "BAD_RESPONSE", "The Agents API did not return JSON.");
      // A proxy can return a plain-text error. Use the HTTP status alone below.
    }
  }
  if (!res.ok) {
    const error = record(raw) && record(raw.error) ? raw.error : null;
    const code = typeof error?.code === "string" && error.code ? clean(error.code) : `HTTP_${res.status}`;
    const message = typeof error?.message === "string" ? clean(error.message) : `The Agents API answered ${res.status}.`;
    return fail(res.status, code, message, res.status === 409 || res.status === 429 || res.status >= 500);
  }
  const value = read(raw, clean);
  return value === null ? fail(res.status, "BAD_RESPONSE", "The Agents API returned an unexpected response.") : { ok: true, value };
}

function readId(raw: unknown) {
  return record(raw) && typeof raw.id === "string" && raw.id ? { id: raw.id } : null;
}

export function createVault(o: AgentsApiOptions, req: { name: string; externalUserId: string }) {
  return request(o, "POST", "/v1/vaults", readId, {
    body: { name: req.name, metadata: { external_user_id: req.externalUserId } },
  });
}

export function addEnvCredential(
  o: AgentsApiOptions,
  vaultId: string,
  req: { name: string; secretName: string; secretValue: string; allowedHosts: string[] },
) {
  return request(o, "POST", `/v1/vaults/${encodeURIComponent(vaultId)}/credentials`, readId, {
    secretValue: req.secretValue,
    body: {
      name: req.name,
      auth: {
        type: "environment_variable",
        secret_name: req.secretName,
        secret_value: req.secretValue,
        networking: { type: "limited", allowed_hosts: req.allowedHosts },
      },
    },
  });
}

/**
 * Ok once the thing is gone: deleted now, or not found (a second cleanup after
 * a lost reply). A busy session (409) still needs another try, and so does a
 * success that says nothing was deleted: the next try finds it gone or deletes it.
 */
async function remove(o: AgentsApiOptions, path: string): Promise<ApiResult<{ deleted: boolean }>> {
  const result = await request(o, "DELETE", path, (raw) =>
    record(raw) && typeof raw.deleted === "boolean" ? { deleted: raw.deleted } : null,
  );
  if (!result.ok && result.status === 404) return { ok: true, value: { deleted: false } };
  if (result.ok && !result.value.deleted) return { ok: false, status: 200, code: "NOT_DELETED", message: "Nothing was deleted.", retryable: true };
  return result;
}

export function deleteVault(o: AgentsApiOptions, vaultId: string) {
  return remove(o, `/v1/vaults/${encodeURIComponent(vaultId)}`);
}

const SESSIONS = "/v1/agents/sessions";

export async function createSession(o: AgentsApiOptions, req: SessionRequest): Promise<ApiResult<SessionView>> {
  const { allowedDomains, spendLimitCents, idleExpiryMinutes } = req;
  if (!Array.isArray(allowedDomains) || allowedDomains.length < 1 || allowedDomains.length > 100) {
    return fail(null, "BAD_REQUEST", "Give the sandbox between 1 and 100 bare host names.");
  }
  for (const host of allowedDomains) {
    if (typeof host !== "string" || !/^[a-z0-9.-]+$/i.test(host)) {
      return fail(null, "BAD_REQUEST", "Each allowed domain must be a bare host name.");
    }
  }
  if (!Number.isSafeInteger(spendLimitCents) || spendLimitCents <= 0) {
    return fail(null, "BAD_REQUEST", "The spending limit must be a positive whole number of cents.");
  }
  if (!Number.isSafeInteger(idleExpiryMinutes) || idleExpiryMinutes < 1 || idleExpiryMinutes > 43_200) {
    return fail(null, "BAD_REQUEST", "The idle expiry must be between 1 and 43,200 whole minutes.");
  }
  return request(o, "POST", SESSIONS, readSession, {
    body: {
      agent: { model: req.model, instructions: req.instructions },
      environment: {
        type: "openai_hosted",
        container_size: req.containerSize ?? "small",
        network: { access: "restricted", allowed_domains: allowedDomains },
      },
      vault_ids: req.vaultIds,
      ...(req.input !== undefined ? { input: req.input } : {}),
      spend_control: { limit: spendLimitCents },
      expires_after: { anchor: "last_active_at", minutes: idleExpiryMinutes },
      metadata: req.metadata,
    },
  });
}

function sessionPath(id: string) {
  return `${SESSIONS}/${encodeURIComponent(id)}`;
}

/** A reading of another session than the one asked for is no reading of it. */
export function getSession(o: AgentsApiOptions, id: string) {
  return request(o, "GET", sessionPath(id), (raw, clean) => {
    const view = readSession(raw, clean);
    return view && view.id === id ? view : null;
  });
}

/**
 * Sessions whose metadata matches exactly, newest first: how a session whose
 * create reply was lost is found. OpenAI's list can lag a new session, so an
 * empty answer does not prove none was made.
 */
/** What a lookup by metadata found: the matching sessions Holo could read, and how many more matched that it could not. */
export type Lookup = { sessions: SessionView[]; unreadable: number };

/**
 * Sessions whose own metadata matches, whatever the list was filtered by.
 * Each entry is checked on its own: one Holo cannot read neither hides a
 * readable match nor is taken for one; a matching one is counted as unreadable.
 */
export function findSessions(o: AgentsApiOptions, metadata: Record<string, string>) {
  const query = new URLSearchParams({ limit: "20", order: "desc" });
  for (const [k, value] of Object.entries(metadata)) query.set(`metadata[${k}]`, value);
  return request(o, "GET", `${SESSIONS}?${query}`, (raw, clean): Lookup | null => {
    if (!record(raw) || !Array.isArray(raw.data)) return null;
    const found: Lookup = { sessions: [], unreadable: 0 };
    for (const item of raw.data) {
      const own = record(item) && record(item.metadata) ? item.metadata : null;
      if (!own || !Object.entries(metadata).every(([k, value]) => own[k] === value)) continue;
      const view = readSession(item, clean);
      if (view) found.sessions.push(view);
      else found.unreadable++;
    }
    return found;
  });
}

export function listItems(o: AgentsApiOptions, id: string, { after, limit = 100 }: { after?: string; limit?: number } = {}) {
  const query = new URLSearchParams({ order: "asc", limit: String(limit) });
  if (after !== undefined) query.set("after", after);
  return request(o, "GET", `${sessionPath(id)}/items?${query}`, (raw) => {
    if (!record(raw) || !Array.isArray(raw.data) || typeof raw.has_more !== "boolean") return null;
    const items: unknown[] = raw.data;
    return { items, hasMore: raw.has_more, lastId: typeof raw.last_id === "string" ? raw.last_id : null };
  });
}

export function sendMessage(o: AgentsApiOptions, id: string, text: string, idempotencyKey: string) {
  const input = [{ role: "user", content: [{ type: "input_text", text }] }];
  return request(o, "POST", `${sessionPath(id)}/events`, () => ({}), {
    idempotencyKey,
    body: { events: [{ type: "agent.session.input.message", input }] },
  });
}

/** OpenAI's 202 says the cancel was accepted, not that the turn has stopped: read the session's status for that. */
export function cancelTurn(o: AgentsApiOptions, id: string, idempotencyKey: string) {
  return request(o, "POST", `${sessionPath(id)}/events`, () => ({}), {
    idempotencyKey,
    body: { events: [{ type: "agent.session.input.cancel" }] },
  });
}

export function deleteSession(o: AgentsApiOptions, id: string) {
  return remove(o, sessionPath(id));
}
