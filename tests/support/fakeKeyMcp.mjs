import http from "node:http";

// A stand-in for an app that hosts its own connection point and signs in with a key (D-288), the way JSKIT's MCP
// endpoint does (`POST /api/mcp`, Streamable HTTP with one JSON answer a request, no session and no stream): each
// request carries `Authorization: Bearer <key>` and, for a key that acts for whoever it names, `Act-As-User: <email or
// id>`, and the answer names the user's id in `Acting-As-User`. GET and DELETE answer 405. `keys` maps each key the app
// takes to the user a plain personal key is (`actAs: false`); with `actAs` on (the default) any key acts for the user
// named. `state.requests` holds each request's key, named user, method and tool; `revoke(key)` makes it turn a key down.

const USERS = [
  { id: "17", email: "pat@example.com", name: "Pat" },
  { id: "23", email: "sam@example.com", name: "Sam" }
];

const TOOLS = [
  { name: "projects.list", title: "List projects", description: "Lists the projects the person sees.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  {
    name: "projects.create",
    title: "Make a project",
    description: "Makes a project.",
    inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    annotations: { readOnlyHint: false, destructiveHint: false }
  }
];

/**
 * Starts the stand-in on a port the system picks; it stops when the test ends.
 * @param {{ after: (work: () => unknown) => void }} context the test's context
 * @param {{ keys?: Record<string, string>, actAs?: boolean }} [options]
 */
export async function startFakeKeyMcp(context, { keys = { "key-good": "17" }, actAs = true } = {}) {
  const state = { requests: [], revoked: new Set() };
  const userOf = (named) => USERS.find((user) => user.id === named || user.email === named) || null;

  const server = http.createServer((request, response) => {
    const send = (status, body, headers = {}) => {
      response.writeHead(status, { "content-type": "application/json", ...headers });
      response.end(body === undefined ? "" : JSON.stringify(body));
    };
    if (request.method !== "POST") return send(405, { error: "This MCP endpoint answers POST only; it opens no stream." }, { allow: "POST" });
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", () => {
      const key = /^Bearer (.+)$/u.exec(String(request.headers.authorization || ""))?.[1] || "";
      const named = String(request.headers["act-as-user"] || "");
      const message = JSON.parse(text || "null");
      state.requests.push({ key, actAs: named, method: message?.method, tool: message?.params?.name || null });
      if (!(key in keys) || state.revoked.has(key)) return send(401, { error: "Not signed in." }, { "www-authenticate": 'Bearer error="invalid_token"' });
      const user = actAs ? (named ? userOf(named) : null) : userOf(keys[key]);
      if (!user) return send(401, { error: named ? "No such user." : "Name the user to act as." });
      const headers = { "acting-as-user": user.id };
      if (message.id === undefined) return send(202, undefined, headers);
      const answer = (result) => send(200, { jsonrpc: "2.0", id: message.id, result }, headers);
      if (message.method === "initialize") return answer({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "Projects", version: "1" } });
      if (message.method === "tools/list") return answer({ tools: TOOLS });
      if (message.method === "tools/call" && message.params?.name === "projects.list") return answer({ content: [{ type: "text", text: `${user.name}'s projects: Harbour, Bridge` }] });
      if (message.method === "tools/call" && message.params?.name === "projects.create") {
        return answer({ content: [{ type: "text", text: `${user.name} made the project ${message.params.arguments?.name}.` }] });
      }
      return send(200, { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "No such method." } }, headers);
    });
    return undefined;
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, url: `${base}/api/mcp`, state, revoke: (key) => state.revoked.add(key) };
}
