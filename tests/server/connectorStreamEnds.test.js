import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { publicFetch } from "../../packages/account/src/server/publicAddress.js";
import { createConnector } from "../../packages/integrations/src/server/connector.js";

// How an app's event stream (D-265, connector.js stream) ends when the app won't hold one: a 405 to its GET is an app
// that offers no stream ("none"), a 404 a session it no longer has ("gone"); the event streams open either again after
// their pause (connectorStreamSweeps.integration.test.js). Against a stand-in MCP server on this machine; no database.
const ENV = Object.freeze({ APP_PUBLIC_URL: "http://localhost:4000" });

/** A stand-in MCP server that opens a session and answers its stream's GET with `status`; each request kept. */
async function standInApp(context, status) {
  const requests = [];
  const server = http.createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => { text += chunk; });
    request.on("end", () => {
      const message = text ? JSON.parse(text) : null;
      requests.push([request.method, message?.method ?? null]);
      if (request.method === "GET") return response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error: "no stream" }));
      if (request.method === "DELETE" || message?.id === undefined) return response.writeHead(202).end();
      response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "session-1" }).end(JSON.stringify({
        jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "Projects", version: "1" } }
      }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const plugin = { id: "projects", name: "Projects", mcp: { url: `http://127.0.0.1:${server.address().port}/mcp` } };
  // The stand-in is on this machine, which only tests may reach.
  const connector = createConnector({ connectorApps: null, env: ENV, sealed: (value) => value, opened: (value) => value, fetch: publicFetch(true), catalogue: [plugin] });
  return { plugin, connector, requests };
}

/** The app's stream, until it ends: why it ended, and whether it was ever open. */
async function listened(app) {
  let open = false;
  const ended = await app.connector.stream(app.plugin, { token: "key-1" }, {
    signal: new AbortController().signal,
    onOpen: async () => { open = true; },
    onNotification: async () => {},
    onLink: async () => false
  });
  return { ended, open };
}

test("an app answering its stream 405 offers no stream: the stream ends as none, never opened", async (context) => {
  const app = await standInApp(context, 405);
  assert.deepEqual(await listened(app), { ended: "none", open: false });
  assert.deepEqual(app.requests.slice(0, 3), [["POST", "initialize"], ["POST", "notifications/initialized"], ["GET", null]]);
});

test("an app answering its stream 404 no longer has the session: the stream ends as gone, never opened", async (context) => {
  const app = await standInApp(context, 404);
  assert.deepEqual(await listened(app), { ended: "gone", open: false });
});
