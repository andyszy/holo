/**
 * Local fake of Holo's OpenAI vaults, Agents sessions and hosted agent.
 * State lives in memory. Only the guide and /person GETs are real; commands
 * are display text. No streaming, webhooks or real sandbox.
 *
 *   node scripts/fake-agents-api.mjs
 */
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { URL } from "node:url";

const port = Number(process.env.FAKE_OPENAI_PORT ?? 4399);
const apiKey = process.env.FAKE_OPENAI_KEY ?? "sk-fake-local-0000000000000000";
const holoApi = process.env.FAKE_HOLO_API ?? "http://127.0.0.1:3211/api/v1";
const guide = process.env.FAKE_HOLO_GUIDE ?? "http://127.0.0.1:4317/build";
const turnMs = Number(process.env.FAKE_TURN_MS ?? 1500);

const vaults = new Map();
const sessions = new Map();
const id = (prefix) => `${prefix}_${randomBytes(12).toString("hex")}`;
const now = () => Math.floor(Date.now() / 1000);
const error = (status, message, code = "invalid_request_error") => [status, { error: { message, code } }];

function sessionView(session) {
  const { steps, running } = session;
  return {
    id: session.id,
    object: "agent.session",
    created_at: session.created,
    last_active_at: session.lastActive,
    status: session.status,
    spend_control: { limit: session.limit, consumed: consumed(steps) },
    required_actions: [],
    error: null,
    usage: running && running.step <= 1 ? null : {
      input_tokens: steps * 9000,
      input_tokens_details: { cached_tokens: steps * 6000 },
      output_tokens: steps * 300,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: steps * 9300,
    },
    agent: { model: session.model },
    environment: session.environment,
    vault_ids: session.vaultIds,
    metadata: session.metadata,
  };
}

function consumed(steps) {
  // Dollars per million tokens, converted to cents before rounding the total.
  const cost = 3000 * 10 + 6000 * 0.40 + 300 * 40;
  return Math.floor(steps * cost * 100 / 1_000_000);
}

function holoKey(session) {
  for (const vaultId of session.vaultIds) {
    const key = vaults.get(vaultId)?.get("HOLO_KEY");
    if (key !== undefined) return key;
  }
  return "__OPENAI_PLACEHOLDER_HOLO_KEY__";
}

function message(turn, text, phase) {
  return {
    type: "message",
    id: id("msg"),
    turn_id: turn.id,
    role: phase ? "assistant" : "user",
    ...(phase && { phase, status: "completed" }),
    content: [{ type: phase ? "output_text" : "input_text", text }],
  };
}

function commandSteps(session, turn, command, request) {
  const item = {
    type: "command_execution",
    id: id("cmd"),
    turn_id: turn.id,
    command: `/bin/bash -lc '${command}'`,
    cwd: "/workspace",
    status: "in_progress",
    output: "",
    exit_code: null,
    duration_ms: null,
  };
  return [
    () => session.items.push(item),
    async () => {
      const { signal } = turn.controller;
      let output;
      let exitCode = 0;
      try {
        output = await request(AbortSignal.any([signal, AbortSignal.timeout(15_000)]));
      } catch (err) {
        output = err.message;
        exitCode = 7;
      }
      if (signal.aborted) return;
      Object.assign(item, { status: "completed", output, exit_code: exitCode, duration_ms: turnMs });
    },
  ];
}

function turnSteps(session, turn) {
  const say = (phase, text) => session.items.push(message(turn, text, phase));
  if (!turn.first) {
    return [
      () => say("commentary", `Thinking about: ${turn.text.slice(0, 80)}`),
      () => say("final_answer", `You said: ${turn.text}. In a real session I would plan, check and commit it now.`),
    ];
  }

  let here;
  const person = `${holoApi}/person`;
  const command = `curl -s ${person} -H "Authorization: Bearer $HOLO_KEY" -H "X-Agent-Name: Astra"`;
  return [
    () => say("commentary", "I'll read the guide first, then ask where you are standing."),
    ...commandSteps(session, turn, `curl -s ${guide} | head -c 200`, async (signal) => {
      const response = await fetch(guide, { signal });
      return (await response.text()).slice(0, 200);
    }),
    ...commandSteps(session, turn, command, async (signal) => {
      const key = holoKey(session);
      // A header validation error from fetch can include the offending value.
      if (!/^[\x20-\x7e]+$/.test(key)) throw new Error("Invalid HOLO_KEY header value");
      const response = await fetch(person, {
        signal,
        headers: { Authorization: `Bearer ${key}`, "X-Agent-Name": "Astra" },
      });
      const body = (await response.text()).replaceAll(key, "$HOLO_KEY");
      try {
        here = JSON.parse(body)?.here;
      } catch {
        // Non-JSON errors still belong in the command output.
      }
      return `HTTP ${response.status}\n${body}`;
    }),
    () => {
      const reading = here === undefined ? "I couldn't read your location." : `Holo says "here": ${JSON.stringify(here)}.`;
      say("final_answer", `${reading} I could build a bench, a lantern or a little garden. Which would you like?`);
    },
  ];
}

function stop(session, status) {
  if (session.running) {
    clearTimeout(session.running.timer);
    session.running.controller.abort();
    session.running = null;
  }
  session.queue.length = 0;
  session.status = status;
}

function start(session, turn) {
  session.running = turn;
  session.status = "in_progress";
  turn.controller = new AbortController();
  turn.step = 0;
  const steps = turnSteps(session, turn);

  async function tick() {
    if (consumed(session.steps) >= session.limit) {
      stop(session, "budget_reached");
      return;
    }
    session.lastActive = now();
    session.steps++;
    await steps[turn.step++]();
    // A cancel or delete can arrive while a real GET is in flight.
    if (session.running !== turn) return;
    if (turn.step < steps.length) {
      turn.timer = setTimeout(tick, turnMs);
    } else if (session.queue.length) {
      start(session, session.queue.shift());
    } else {
      session.running = null;
      session.status = "idle";
    }
  }

  turn.timer = setTimeout(tick, turnMs);
}

function enqueue(session, text, first = false) {
  const turn = { id: id("turn"), text, first };
  session.items.push(message(turn, text));
  if (session.running) session.queue.push(turn);
  else start(session, turn);
}

function createSession(body) {
  const { agent, environment, vault_ids: vaultIds, input, spend_control, metadata } = body;
  const network = environment?.network;
  const domains = network?.allowed_domains;
  if (
    environment?.type !== "openai_hosted" || network?.access !== "restricted" ||
    !Array.isArray(domains) || domains.length < 1 || domains.length > 100 ||
    domains.some((domain) => typeof domain !== "string" || !domain.trim() || /[/*:]/.test(domain))
  ) {
    return error(400, "Expected a hosted environment with 1-100 restricted network domains");
  }
  if (!Array.isArray(vaultIds) || vaultIds.some((vaultId) => !vaults.has(vaultId))) {
    return error(400, "Invalid vault_ids");
  }
  if (typeof agent?.model !== "string" || (input !== undefined && typeof input !== "string") || !Number.isFinite(spend_control?.limit)) {
    return error(400, "Expected agent.model, spend_control.limit and input as text if given");
  }
  const created = now();
  const session = {
    id: id("sess"),
    created,
    lastActive: created,
    model: agent.model,
    environment: { container_size: "small", ...environment },
    vaultIds,
    limit: spend_control.limit,
    metadata: metadata ?? {},
    status: "idle",
    steps: 0,
    items: [],
    queue: [],
    answers: new Map(),
    deleteConflictSent: false,
  };
  sessions.set(session.id, session);
  // Without input the session waits, idle, for its first message.
  if (typeof input === "string") enqueue(session, input, true);
  return [200, sessionView(session)];
}

function listItems(items, params) {
  const limit = Math.min(100, Number(params.get("limit") ?? 20));
  if (!Number.isInteger(limit) || limit < 1) return error(400, "Invalid limit");
  const after = params.get("after");
  const start = after ? items.findIndex((item) => item.id === after) + 1 : 0;
  if (after && !start) return error(400, "Unknown after cursor");
  const data = items.slice(start, start + limit);
  return [200, {
    object: "list",
    data,
    first_id: data[0]?.id ?? null,
    last_id: data.at(-1)?.id ?? null,
    has_more: start + data.length < items.length,
  }];
}

function applyEvents(session, events) {
  if (!Array.isArray(events)) return error(400, "Expected events");
  // Validate the whole batch before appending any items or cancelling a turn.
  const actions = [];
  for (const event of events) {
    if (event?.type === "agent.session.input.cancel") {
      actions.push(null);
    } else if (event?.type === "agent.session.input.message") {
      if (session.status === "budget_reached") {
        return error(400, "Session budget exceeded", "session_budget_exceeded");
      }
      const user = event.input?.[0];
      const part = user?.content?.[0];
      if (user?.role !== "user" || part?.type !== "input_text" || typeof part.text !== "string") {
        return error(400, "Expected user input_text");
      }
      actions.push(part.text);
    } else {
      return error(400, "Unknown event type");
    }
  }
  for (const text of actions) {
    if (text !== null) enqueue(session, text, session.items.length === 0);
    else if (session.running) stop(session, "idle");
  }
  return [200, {}];
}

function route(method, url, headers, body) {
  const path = url.pathname;
  if (method === "POST" && path === "/v1/vaults") {
    const vaultId = id("vault");
    vaults.set(vaultId, new Map());
    return [200, { id: vaultId, object: "vault", name: body.name, metadata: body.metadata ?? {}, created_at: now() }];
  }
  const vaultRoute = path.match(/^\/v1\/vaults\/([^/]+)(\/credentials)?$/);
  if (vaultRoute) {
    const [, vaultId, credentials] = vaultRoute;
    const vault = vaults.get(vaultId);
    if (!vault) return error(404, "Unknown vault", "not_found");
    if (method === "DELETE" && !credentials) {
      vaults.delete(vaultId);
      return [200, { id: vaultId, object: "vault.deleted", deleted: true }];
    }
    if (method === "POST" && credentials) {
      const { type, secret_name, secret_value, networking } = body.auth ?? {};
      if (type !== "environment_variable" || typeof secret_name !== "string" ||
          typeof secret_value !== "string" || !secret_value || networking?.type !== "limited" ||
          !Array.isArray(networking.allowed_hosts)) {
        return error(400, "Invalid environment variable credential");
      }
      vault.set(secret_name, secret_value);
      return [200, {
        id: id("credential"),
        object: "vault.credential",
        vault_id: vaultId,
        name: body.name,
        auth: { type, secret_name, networking },
      }];
    }
  }

  if (method === "POST" && path === "/v1/agents/sessions") return createSession(body);
  if (method === "GET" && path === "/v1/agents/sessions") {
    const wanted = [...url.searchParams].filter(([k]) => /^metadata\[.+\]$/.test(k)).map(([k, value]) => [k.slice(9, -1), value]);
    const data = [...sessions.values()].filter((s) => wanted.every(([k, value]) => s.metadata[k] === value)).reverse().map(sessionView);
    return [200, { object: "list", data, has_more: false }];
  }
  const sessionRoute = path.match(/^\/v1\/agents\/sessions\/([^/]+)(?:\/(items|events))?$/);
  if (sessionRoute) {
    const [, sessionId, resource] = sessionRoute;
    const session = sessions.get(sessionId);
    if (!session) return error(404, "Unknown session", "not_found");
    if (method === "GET" && !resource) return [200, sessionView(session)];
    if (method === "GET" && resource === "items") return listItems(session.items, url.searchParams);
    if (method === "POST" && resource === "events") {
      const key = headers["idempotency-key"];
      if (!key) return error(400, "Missing Idempotency-Key");
      if (!session.answers.has(key)) session.answers.set(key, applyEvents(session, body.events));
      return session.answers.get(key);
    }
    if (method === "DELETE" && !resource) {
      if (session.running && !session.deleteConflictSent) {
        session.deleteConflictSent = true;
        return error(409, "Session is running", "session_in_progress");
      }
      stop(session, "idle");
      sessions.delete(sessionId);
      return [200, { id: sessionId, object: "agent.session.deleted", deleted: true }];
    }
  }
  return error(404, "Unknown route", "not_found");
}

async function handle(req, url) {
  const { method, headers } = req;
  if (method === "GET" && url.pathname === "/healthz") return [200, "ok"];
  if (headers.authorization !== `Bearer ${apiKey}`) return error(401, "bad key", "invalid_api_key");
  if (url.pathname.startsWith("/v1/agents/") && headers["openai-beta"] !== "agents=v1") {
    return error(400, "Expected OpenAI-Beta: agents=v1");
  }
  let body;
  if (method === "POST") {
    req.setEncoding("utf8");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    try {
      body = JSON.parse(raw);
    } catch {
      return error(400, "Invalid JSON");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return error(400, "Expected a JSON object");
  }
  return route(method, url, headers, body);
}

function logPath(path) {
  // Keep route names and generated IDs, never arbitrary path segments or query strings.
  const known = /^(?:healthz|v1|vaults|credentials|agents|sessions|items|events|(?:vault|sess)_[a-f0-9]{24})$/;
  return path.split("/").map((part) => !part || known.test(part) ? part : "[redacted]").join("/");
}

const server = createServer(async (req, res) => {
  let path = "/unknown";
  let result;
  try {
    const url = new URL(req.url, "http://127.0.0.1");
    path = logPath(url.pathname);
    result = await handle(req, url);
  } catch {
    result = error(500, "Request failed", "server_error");
  }
  const [status, body] = result;
  const text = typeof body === "string";
  res.writeHead(status, { "Content-Type": text ? "text/plain" : "application/json" });
  res.end(text ? body : JSON.stringify(body));
  console.log(`${req.method} ${path} ${status}`);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`fake agents api listening on http://127.0.0.1:${server.address().port}`);
});
