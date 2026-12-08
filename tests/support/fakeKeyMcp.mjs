import http from "node:http";

// A stand-in for an app that hosts its own connection point and signs in with a key (D-288, D-290), the way
// docs/mcp-keys.md says, as JSKIT's MCP endpoint does (`POST /api/mcp`, Streamable HTTP with one JSON answer a
// request, no session and no stream): each request carries `Authorization: Bearer <key>`, and the answer names the user
// it acted as in `Acting-As-User`. A user key acts only as the person who made it: it names nobody, or that person
// (by address or id), and naming anyone else is 403. A super key acts as whoever `Act-As-User` names: naming nobody is
// 400, a user the app doesn't have 403. An unknown or revoked key is 401. GET and DELETE answer 405. `keys` maps each
// key to the id of the user who made it, or to `{ super: true }`; `state.requests` holds each request's key, named
// user, method and tool; `revoke(key)` makes it turn a key down.

const USERS = [
  { id: "17", email: "pat@example.com", name: "Pat" },
  { id: "23", email: "sam@example.com", name: "Sam" },
  { id: "5", email: "ada@example.com", name: "Ada" }
];

/** Pat's and Sam's user keys, and a super key Ada, an admin, made. */
const KEYS = Object.freeze({ "key-pat": "17", "key-sam": "23", "key-super": { super: true } });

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
 * @param {{ keys?: Record<string, string | { super: true }> }} [options]
 */
export async function startFakeKeyMcp(context, { keys = KEYS } = {}) {
  const state = { requests: [], revoked: new Set() };
  const userOf = (named) => USERS.find((user) => user.id === named || user.email === named) || null;

  /** Who a request acts as, or why it's refused: `{ user }` or `{ status, error }`. */
  function actingAs(key, named) {
    const made = keys[key];
    if (made?.super) {
      if (!named) return { status: 400, error: "Name the user to act as in Act-As-User." };
      const user = userOf(named);
      return user ? { user } : { status: 403, error: "No such user." };
    }
    const maker = userOf(made);
    if (named && userOf(named) !== maker) return { status: 403, error: "This key acts only as the person who made it." };
    return { user: maker };
  }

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
      if (!Object.hasOwn(keys, key) || state.revoked.has(key)) return send(401, { error: "Not signed in." }, { "www-authenticate": 'Bearer error="invalid_token"' });
      const { user, status, error } = actingAs(key, named);
      if (!user) return send(status, { error });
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
