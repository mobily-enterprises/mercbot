import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { createHttpHub } from "../../packages/integrations/src/server/hubLink.js";

// The hub's bridge as a linked copy reaches it over HTTPS (D-31, hubLink.js createHttpHub), against a stand-in hub on
// this machine: what the copy sends, and each way the hub can fail it, as the person reads it.

/**
 * A stand-in hub answering each request with `answer(request)`, `[status, body]` (body a value sent as JSON, or a
 * string sent as it is); each request kept in `requests` with its method, path, authorization and JSON body.
 */
async function standInHub(context, answer) {
  const requests = [];
  const server = http.createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => { text += chunk; });
    request.on("end", () => {
      requests.push({ method: request.method, path: request.url, authorization: request.headers.authorization ?? null, body: text ? JSON.parse(text) : null });
      const [status, body] = answer(request);
      response.writeHead(status, { "content-type": "application/json" }).end(typeof body === "string" ? body : JSON.stringify(body));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return { base: `http://127.0.0.1:${server.address().port}`, requests };
}

/** An address on this machine where nothing listens: a port the system gave, then let go. */
async function closedPort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const refusal = (error) => ({ statusCode: error.statusCode, code: error.code, message: error.message, params: error.params });

test("a linked copy proves itself to the hub with its install token, and gets the hub's answer as it is", async (context) => {
  const hub = await standInHub(context, () => [200, { url: "https://hub.example/account/connect?lent=s1" }]);
  const answer = await createHttpHub(hub.base, "install-token-1").start({ pluginId: "google-drive", remoteRef: "ref-1" });
  assert.deepEqual(answer, { url: "https://hub.example/account/connect?lent=s1" });
  assert.deepEqual(hub.requests, [{
    method: "POST", path: "/api/bridge/connections", authorization: "Bearer install-token-1", body: { pluginId: "google-drive", remoteRef: "ref-1" }
  }]);
});

test("a copy not linked yet asks the hub for a link without any token", async (context) => {
  const hub = await standInHub(context, () => [200, { id: "request-1", code: "KQ7M-3PXD", pollSecret: "poll-1", approveUrl: "https://hub.example/account/link?link=KQ7M-3PXD" }]);
  const answer = await createHttpHub(hub.base).createLinkRequest("Pat's laptop");
  assert.equal(answer.code, "KQ7M-3PXD");
  assert.deepEqual(hub.requests, [{ method: "POST", path: "/api/bridge/link-requests", authorization: null, body: { name: "Pat's laptop" } }]);
});

test("a hub out of reach is a 502 naming its host and what to check", async () => {
  const port = await closedPort();
  const error = await createHttpHub(`http://127.0.0.1:${port}`, "install-token-1").status("ref-1").then(() => null, (caught) => caught);
  assert.deepEqual(refusal(error), {
    statusCode: 502,
    code: "integrations_hub_unreachable",
    message: `Couldn't reach 127.0.0.1:${port}. Check this server's internet connection and try again.`,
    params: { host: `127.0.0.1:${port}` }
  });
});

test("a hub that fails without saying why is a 502 saying it didn't answer", async (context) => {
  const hub = await standInHub(context, () => [500, "<html>Internal Server Error</html>"]);
  const error = await createHttpHub(hub.base, "install-token-1").token("ref-1").then(() => null, (caught) => caught);
  assert.deepEqual(refusal(error), { statusCode: 502, code: "integrations_hub_silent", message: "Mercbot's hub didn't answer.", params: {} });
});

test("the hub's own refusal is passed on as a 502 with its words, code and values", async (context) => {
  const hub = await standInHub(context, () => [403, { error: "This connection belongs to another account.", code: "bridge_connection_elsewhere", params: { ref: "ref-1" } }]);
  const error = await createHttpHub(hub.base, "install-token-1").disconnect("ref-1").then(() => null, (caught) => caught);
  assert.deepEqual(refusal(error), {
    statusCode: 502, code: "bridge_connection_elsewhere", message: "This connection belongs to another account.", params: { ref: "ref-1" }
  });
  assert.deepEqual(hub.requests.map((request) => [request.method, request.path]), [["DELETE", "/api/bridge/connections/ref-1"]]);
});

test("the hub turning the install token down stays a 401, coded as the hub's refusal when it names no code", async (context) => {
  const hub = await standInHub(context, () => [401, { error: "This copy isn't linked any more." }]);
  const error = await createHttpHub(hub.base, "install-token-1").unlink().then(() => null, (caught) => caught);
  assert.deepEqual(refusal(error), { statusCode: 401, code: "integrations_hub_refused", message: "This copy isn't linked any more.", params: {} });
  assert.deepEqual(hub.requests.map((request) => [request.method, request.path, request.authorization]), [["DELETE", "/api/bridge/install", "Bearer install-token-1"]]);
});
