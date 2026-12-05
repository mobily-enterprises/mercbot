import { createHash } from "node:crypto";
import http from "node:http";

// A stand-in Vibe64 workspace (D-265) for the Vibe64 connector's tests: the MCP server a Vibe64 workspace serves at its
// own address (public Vibe64's Colleague MCP server, genesis/program/colleague/mcp-server.md), over Streamable HTTP with
// server-sent events.
// - Sign-in, the MCP way: POST /mcp without a key answers 401 naming its protected-resource description (RFC 9728),
//   which names the workspace itself as its sign-in server (RFC 8414 at /.well-known/oauth-authorization-server);
//   /oauth/register registers a client (RFC 7591), /oauth/authorize is the person approving, /oauth/token checks PKCE,
//   the client, the return address and the resource (RFC 8707) and rotates refresh keys, /oauth/revoke withdraws.
// - Its actions, each answering its value as JSON text and structured content: list_projects, list_sessions, read_chat,
//   send_message, answer_question, stop_turn, watch, unwatch, list_watches, list_watch_sources, wait_for_events, and
//   the two secure requests, save_session and request_secret, which ask the person on the workspace's own page with a
//   URL elicitation while the action runs (or, with `settings.requiredError`, answer that they need the person first,
//   -32042) and answer only the outcome. Neither takes a secret's value as an input.
// - Its events: a watch lives on the connection (MCP session) that made it, at most 32 a connection, once unless told
//   otherwise; `report` sends what one saw as notifications/message (logger "vibe64.watch") on its connection's open
//   stream, and `endWatch` the end of one. `ask` sends a URL elicitation outside any action.
// - Failures on the way: with `settings.watchFails` (an HTTP status), a watch action is answered that status and nothing
//   else, as a proxy in front of a workspace answers while it restarts; `failedWatches` resolves once that many were.
// - Floods: `flood(bytes)` sends that many bytes on the first open stream with no end to its message, then closes it.
// Each stand-in is one workspace: two of them are two sign-in servers.

const object = (properties = {}, required = []) => ({ type: "object", properties, required });
const TOOLS = [
  { name: "list_projects", title: "List projects", description: "List the projects you may open.", inputSchema: object(), annotations: { readOnlyHint: true } },
  { name: "list_sessions", title: "List sessions", description: "List a project's open sessions with their chats' state.", inputSchema: object({ projectSlug: { type: "string" } }, ["projectSlug"]), annotations: { readOnlyHint: true } },
  { name: "read_chat", title: "Read a chat", description: "Read a session's chat.", inputSchema: object({ projectSlug: { type: "string" }, sessionId: { type: "string" } }, ["projectSlug", "sessionId"]), annotations: { readOnlyHint: true } },
  { name: "send_message", title: "Send a message", description: "Send a message to a session's chat.", inputSchema: object({ projectSlug: { type: "string" }, sessionId: { type: "string" }, text: { type: "string" } }, ["projectSlug", "sessionId", "text"]) },
  { name: "answer_question", title: "Answer a question", description: "Answer the chat's questions.", inputSchema: object({ projectSlug: { type: "string" }, sessionId: { type: "string" } }, ["projectSlug", "sessionId"]) },
  { name: "stop_turn", title: "Stop the AI", description: "Stop the running turn.", inputSchema: object({ projectSlug: { type: "string" }, sessionId: { type: "string" } }, ["projectSlug", "sessionId"]) },
  {
    name: "watch",
    title: "Watch",
    description: "Be told when something happens, as notifications/message (logger \"vibe64.watch\").",
    inputSchema: object({ projectSlug: { type: "string" }, sessionId: { type: "string" }, condition: { type: "string" }, source: { type: "string" }, once: { type: "boolean" } }, ["projectSlug", "condition"]),
    annotations: { readOnlyHint: true }
  },
  { name: "unwatch", title: "Stop watching", description: "End one of this connection's watches.", inputSchema: object({ watchId: { type: "string" } }, ["watchId"]) },
  { name: "list_watches", title: "List watches", description: "This connection's watches.", inputSchema: object(), annotations: { readOnlyHint: true } },
  { name: "list_watch_sources", title: "List watch sources", description: "What else can be watched.", inputSchema: object(), annotations: { readOnlyHint: true } },
  { name: "wait_for_events", title: "Wait for events", description: "For a client that does not show MCP notifications.", inputSchema: object(), annotations: { readOnlyHint: true } },
  { name: "save_session", title: "Save a session", description: "Ask the person to confirm saving a session.", inputSchema: object({ projectSlug: { type: "string" }, sessionId: { type: "string" } }, ["projectSlug", "sessionId"]) },
  {
    name: "request_secret",
    title: "Request a secret",
    description: "Ask the person for a secret value on a one-time Vibe64 page.",
    inputSchema: object({ projectSlug: { type: "string" }, name: { type: "string" }, purpose: { type: "string" }, destination: { type: "string" } }, ["projectSlug", "name", "purpose", "destination"])
  }
];
const MOST_WATCHES = 32;

const challenge = (verifier) => createHash("sha256").update(verifier).digest("base64url");

/**
 * Starts the stand-in on a port the system picks; it stops when the test ends. `settings.linkOrigin` makes the links it
 * asks Mercbot to show point at another site, and `settings.form` makes it ask with a form of its own instead.
 * @param {{ after: (work: () => unknown) => void }} context the test's context
 */
export async function startFakeVibe64(context) {
  const settings = { linkOrigin: "", form: false, requiredError: false, watchFails: 0 };
  const clients = new Map();
  const codes = new Map();
  const access = new Map();
  const refresh = new Map();
  /** @type {Map<string, { id: string, capabilities: object, watches: Map<string, object>, stream: import("node:http").ServerResponse | null, events: number }>} */
  const sessions = new Map();
  // Mercbot's answers to what this server asked it, by request id; and the people's answers on the page, by request.
  const waitingAnswers = new Map();
  const requests = new Map();
  const watchers = [];
  const state = {
    registrations: 0,
    issued: 0,
    refreshes: 0,
    revoked: [],
    calls: [],
    sent: [],
    secrets: [],
    elicitationAnswers: [],
    ended: 0,
    initialized: [],
    failedWatches: 0
  };
  let base = "";
  let asked = 0;
  let watchesMade = 0;
  let codesMade = 0;

  /** Resolves the tests waiting for the watches they expect. */
  const settle = () => {
    for (const watcher of [...watchers]) {
      if (!watcher.ready()) continue;
      watchers.splice(watchers.indexOf(watcher), 1);
      watcher.resolve();
    }
  };
  const json = (response, status, value, headers = {}) =>
    response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(value));
  const sse = (response, message, id = "") => response.write(`${id ? `id: ${id}\n` : ""}event: message\ndata: ${JSON.stringify(message)}\n\n`);

  function issue(grant) {
    state.issued += 1;
    const tokens = { access_token: `v64-access-${state.issued}`, refresh_token: `v64-refresh-${state.issued}`, token_type: "Bearer", expires_in: 3600 };
    access.set(tokens.access_token, grant);
    refresh.set(tokens.refresh_token, grant);
    return tokens;
  }

  function token(response, form) {
    const client = clients.get(form.get("client_id"));
    if (!client) return json(response, 401, { error: "invalid_client" });
    if (form.get("resource") !== `${base}/mcp`) return json(response, 400, { error: "invalid_target" });
    if (form.get("grant_type") === "authorization_code") {
      const code = codes.get(form.get("code"));
      codes.delete(form.get("code"));
      if (!code || code.clientId !== client.id || code.redirectUri !== form.get("redirect_uri") || code.challenge !== challenge(form.get("code_verifier") || "")) {
        return json(response, 400, { error: "invalid_grant" });
      }
      return json(response, 200, issue({ clientId: client.id, live: true }));
    }
    if (form.get("grant_type") === "refresh_token") {
      const grant = refresh.get(form.get("refresh_token"));
      refresh.delete(form.get("refresh_token"));
      if (!grant?.live || grant.clientId !== client.id) return json(response, 400, { error: "invalid_grant" });
      state.refreshes += 1;
      return json(response, 200, issue(grant));
    }
    return json(response, 400, { error: "unsupported_grant_type" });
  }

  /** Asks Mercbot something on a stream, and waits for its answer (POSTed back with the same id). */
  function askMercbot(stream, method, params) {
    asked += 1;
    const id = `ask-${asked}`;
    const answered = new Promise((resolve) => waitingAnswers.set(id, resolve));
    sse(stream, { jsonrpc: "2.0", id, method, params });
    return answered;
  }

  /** A one-time request on the workspace's page: its link, and the person's answer there once they give it. */
  function newRequest(message) {
    const id = `req-${requests.size + 1}`;
    let answer;
    const answered = new Promise((resolve) => { answer = resolve; });
    requests.set(id, { answer, answered });
    const origin = settings.linkOrigin || base;
    return settings.form
      ? { id, answered, params: { mode: "form", message, requestedSchema: { type: "object", properties: { value: { type: "string" } } } } }
      : { id, answered, params: { mode: "url", elicitationId: id, url: `${origin}/requests/${id}`, message } };
  }

  /** A secure request (D-265): its page's link shown while the action runs, then only the outcome; or -32042 first. */
  async function secure(response, message, said, outcome) {
    const request = newRequest(said);
    if (settings.requiredError) {
      sse(response, { jsonrpc: "2.0", id: message.id, error: { code: -32042, message: "The person answers on Vibe64's page first.", data: { elicitations: [request.params] } } });
      return response.end();
    }
    const answer = await askMercbot(response, "elicitation/create", request.params);
    state.elicitationAnswers.push(answer.result || answer.error);
    const value = answer.result?.action === "accept" ? await request.answered : null;
    const result = value === null ? { outcome: "declined" } : outcome(value);
    sse(response, { jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result } });
    return response.end();
  }

  async function call(response, message, session) {
    const { name, arguments: input = {} } = message.params || {};
    state.calls.push({ name, input });
    response.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": session.id });
    const answer = (value, isError = false) => {
      sse(response, { jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }], ...(isError ? { isError: true } : { structuredContent: value }) } });
      response.end();
      setImmediate(settle);
    };
    if (name === "list_projects") return answer({ projects: [{ slug: "vault", name: "Vault" }, { slug: "shop", name: "Shop" }] });
    if (name === "list_sessions") return answer({ projectSlug: input.projectSlug, sessions: [{ sessionId: "vault-1", chat: "waiting-for-person", question: "Which Google project?" }] });
    if (name === "read_chat") return answer({ sessionId: input.sessionId, working: false, questions: [{ number: 1, text: "Which Google project?", options: ["mercury", "venus"] }] });
    if (name === "send_message") {
      state.sent.push({ projectSlug: input.projectSlug, sessionId: input.sessionId, text: input.text });
      return answer({ ok: true, queued: true });
    }
    if (name === "answer_question" || name === "stop_turn") return answer({ ok: true });
    if (name === "watch") {
      if (session.watches.size >= MOST_WATCHES) return answer(`End a watch first (unwatch): a connection keeps at most ${MOST_WATCHES}.`, true);
      if (!input.source && input.sessionId === "gone") return answer("This session is not open in vault.", true);
      watchesMade += 1;
      const watch = { watchId: `w_${watchesMade}`, projectSlug: input.projectSlug, condition: input.condition, once: input.once !== false,
        ...(input.sessionId ? { sessionId: input.sessionId } : {}), ...(input.source ? { source: input.source } : {}) };
      session.watches.set(watch.watchId, watch);
      return answer({ watch: { ...watch, active: true } });
    }
    if (name === "unwatch") return answer({ ok: session.watches.delete(input.watchId) });
    if (name === "list_watches") return answer({ watches: [...session.watches.values()] });
    if (name === "list_watch_sources") return answer({ sources: [{ source: "release", input: ["projectSlug"], conditions: ["published"] }] });
    if (name === "wait_for_events") return answer({ events: [] });
    if (name === "save_session") {
      return secure(response, message, "Mercbot asks you to confirm saving this session.", () => ({ outcome: "confirmed", result: { saved: true } }));
    }
    if (name === "request_secret") {
      return secure(response, message, `Vibe64 needs your ${input.name}`, (value) => {
        state.secrets.push({ projectSlug: input.projectSlug, name: input.name, destination: input.destination, value });
        return { outcome: "set" };
      });
    }
    return answer(`No action ${name}`, true);
  }

  function mcp(request, response, body) {
    const key = /^Bearer (.+)$/u.exec(request.headers.authorization || "")?.[1];
    if (!key || !access.get(key)?.live) {
      return json(response, 401, { error: "invalid_token" }, { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` });
    }
    const session = sessions.get(request.headers["mcp-session-id"]);
    if (request.method === "DELETE") {
      if (session) {
        session.stream?.end();
        sessions.delete(session.id);
        state.ended += 1;
      }
      return response.writeHead(200).end();
    }
    if (request.method === "GET") {
      if (!session) return json(response, 404, { error: "No such session" });
      response.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": session.id });
      response.flushHeaders();
      session.stream = response;
      // The stream is gone once its connection closes (a GET request's own "close" comes as soon as its empty body ends).
      response.on("close", () => {
        if (session.stream === response) session.stream = null;
      });
      settle();
      return undefined;
    }
    const message = JSON.parse(body || "{}");
    if (message.method === "initialize") {
      const id = `v64-session-${sessions.size + state.ended + 1}`;
      const version = message.params?.protocolVersion === "2025-11-25" ? "2025-11-25" : "2025-06-18";
      sessions.set(id, { id, capabilities: message.params?.capabilities || {}, watches: new Map(), stream: null, events: 0 });
      state.initialized.push({ protocolVersion: message.params?.protocolVersion, capabilities: message.params?.capabilities || {} });
      return json(response, 200, {
        jsonrpc: "2.0",
        id: message.id,
        result: { protocolVersion: version, capabilities: { tools: {} }, serverInfo: { name: "Vibe64", version: "1" } }
      }, { "mcp-session-id": id });
    }
    if (!session) return json(response, 404, { jsonrpc: "2.0", id: message.id ?? null, error: { code: -32001, message: "No such session" } });
    // Mercbot's answer to what this server asked it.
    if (message.id !== undefined && !message.method) {
      waitingAnswers.get(message.id)?.(message);
      waitingAnswers.delete(message.id);
      return response.writeHead(202).end();
    }
    if (message.id === undefined) return response.writeHead(202).end();
    if (message.method === "tools/list") return json(response, 200, { jsonrpc: "2.0", id: message.id, result: { tools: TOOLS } }, { "mcp-session-id": session.id });
    if (message.method === "tools/call" && message.params?.name === "watch" && settings.watchFails) {
      state.failedWatches += 1;
      response.writeHead(settings.watchFails, { "content-type": "text/html" }).end("<html>Bad gateway</html>");
      setImmediate(settle);
      return undefined;
    }
    if (message.method === "tools/call") return call(response, message, session);
    return json(response, 200, { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "No such method" } });
  }

  const handler = (request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      const url = new URL(request.url, base);
      const form = new URLSearchParams(body);
      if (url.pathname === "/mcp") return mcp(request, response, body);
      if (url.pathname === "/.well-known/oauth-protected-resource/mcp") {
        return json(response, 200, { resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ["sessions"] });
      }
      if (url.pathname === "/.well-known/oauth-authorization-server") {
        return json(response, 200, {
          issuer: base,
          authorization_endpoint: `${base}/oauth/authorize`,
          token_endpoint: `${base}/oauth/token`,
          registration_endpoint: `${base}/oauth/register`,
          revocation_endpoint: `${base}/oauth/revoke`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          token_endpoint_auth_methods_supported: ["none"],
          code_challenge_methods_supported: ["S256"]
        });
      }
      if (url.pathname === "/oauth/register" && request.method === "POST") {
        const asked = JSON.parse(body || "{}");
        state.registrations += 1;
        const client = { id: `v64-client-${state.registrations}`, name: asked.client_name, redirectUris: asked.redirect_uris || [] };
        clients.set(client.id, client);
        return json(response, 201, { client_id: client.id, redirect_uris: client.redirectUris, token_endpoint_auth_method: "none" });
      }
      if (url.pathname === "/oauth/authorize") {
        const askedFor = url.searchParams;
        const client = clients.get(askedFor.get("client_id"));
        if (!client || !client.redirectUris.includes(askedFor.get("redirect_uri")) || askedFor.get("code_challenge_method") !== "S256" || askedFor.get("resource") !== `${base}/mcp`) {
          return json(response, 400, { error: "invalid_request" });
        }
        codesMade += 1;
        const code = `v64-code-${codesMade}`;
        codes.set(code, { clientId: client.id, redirectUri: askedFor.get("redirect_uri"), challenge: askedFor.get("code_challenge") });
        const back = new URL(askedFor.get("redirect_uri"));
        back.searchParams.set("code", code);
        back.searchParams.set("state", askedFor.get("state"));
        return response.writeHead(302, { location: back.href }).end();
      }
      if (url.pathname === "/oauth/token" && request.method === "POST") return token(response, form);
      if (url.pathname === "/oauth/revoke" && request.method === "POST") {
        const grant = refresh.get(form.get("token")) || access.get(form.get("token"));
        if (grant) grant.live = false;
        state.revoked.push(form.get("token"));
        return response.writeHead(200).end();
      }
      return json(response, 404, { error: "not_found" });
    });
  };
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => {
    for (const session of sessions.values()) session.stream?.end();
    server.closeAllConnections();
    server.close(resolve);
  }));
  base = `http://127.0.0.1:${server.address().port}`;

  /** The sessions with a stream open. */
  const streaming = () => [...sessions.values()].filter((session) => session.stream);
  const live = () => streaming().flatMap((session) => [...session.watches.values()]);
  const holding = (watchId) => streaming().find((session) => session.watches.has(watchId)) || null;

  return {
    base,
    url: `${base}/mcp`,
    settings,
    state,
    /** The browser's visit to the sign-in address: the person approves, and the workspace sends them back. */
    async consent(signInUrl) {
      const response = await fetch(signInUrl, { redirect: "manual" });
      if (response.status !== 302) throw new Error(`The stand-in refused the sign-in address (${response.status}): ${await response.text()}`);
      return new URL(response.headers.get("location"));
    },
    /** A key for a person signed in already, for the tests that start after the sign-in. */
    signedInKey() {
      return issue({ clientId: "signed-in", live: true }).access_token;
    },
    /** Resolves once a connection has its stream open and `count` watches live on open streams. */
    watching(count = 0) {
      const ready = () => streaming().length > 0 && live().length === count;
      return ready() ? Promise.resolve() : new Promise((resolve) => watchers.push({ ready, resolve }));
    },
    /** Resolves once `count` watch actions were answered with `settings.watchFails`. */
    failedWatches(count) {
      const ready = () => state.failedWatches >= count;
      return ready() ? Promise.resolve() : new Promise((resolve) => watchers.push({ ready, resolve }));
    },
    /** `bytes` bytes on the first open stream, never ending their message, then the stream closed. */
    flood(bytes) {
      const [session] = streaming();
      session.stream.write(`data: ${"x".repeat(bytes)}`);
      session.stream.end();
    },
    /** The watches live on open streams, as the workspace keeps them. */
    liveWatches: () => live(),
    /** What a watch saw, on its connection's stream, as notifications/message (logger "vibe64.watch"): 1 when sent. */
    report(watchId, fields) {
      const session = holding(watchId);
      if (!session) return 0;
      const watch = session.watches.get(watchId);
      if (watch.once) session.watches.delete(watchId);
      session.events += 1;
      const data = { type: "vibe64.watch", watchId, condition: watch.condition, projectSlug: watch.projectSlug, ...(watch.sessionId ? { sessionId: watch.sessionId } : {}),
        ...(watch.source ? { source: watch.source } : {}), ...fields, at: "2026-12-05T12:00:00.000Z" };
      sse(session.stream, { jsonrpc: "2.0", method: "notifications/message", params: { level: "info", logger: "vibe64.watch", data } }, `${session.id}-${session.events}`);
      return 1;
    },
    /** The workspace ends a watch (what it watched went away), telling its connection why: 1 when sent. */
    endWatch(watchId, reason) {
      const session = holding(watchId);
      if (!session) return 0;
      session.watches.delete(watchId);
      const data = { type: "vibe64.watch.ended", watchId, reason, at: "2026-12-05T12:00:00.000Z" };
      sse(session.stream, { jsonrpc: "2.0", method: "notifications/message", params: { level: "info", logger: "vibe64.watch", data } });
      return 1;
    },
    /** A URL elicitation outside any action, on the first open stream: Mercbot's answer once it gives it. */
    ask(message) {
      const [session] = streaming();
      return askMercbot(session.stream, "elicitation/create", newRequest(message).params);
    },
    /** The person answers a request on the workspace's page: a value, or null to decline. */
    answerRequest(id, value) {
      requests.get(id)?.answer(value);
    },
    /** Every key of every grant stops working (the person revoked Mercbot in the workspace). */
    withdrawAll() {
      for (const grant of [...access.values(), ...refresh.values()]) grant.live = false;
    },
    /** How many sessions are open now. */
    openSessions: () => sessions.size
  };
}
