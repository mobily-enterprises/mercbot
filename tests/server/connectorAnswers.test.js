import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import net from "node:net";
import test from "node:test";
import { publicFetch } from "../../packages/account/src/server/publicAddress.js";
import { atAddress, createConnector, resultText } from "../../packages/integrations/src/server/connector.js";
import { addressOfFor } from "../../packages/integrations/src/server/IntegrationsFeature.js";

// An app that hosts its own connection point (D-34, D-265): what a bot reads of each kind of part an action answers, and
// what Mercbot says when an account has no address, the app answers nothing, or it needs the person on a page Mercbot
// can't show; and where a copy may reach such an app. The app is a stand-in answering as an MCP server would, with no
// network and no database; the catalogue entry is plugins/vibe64/plugin.json itself.
const VIBE64 = JSON.parse(readFileSync(new URL("../../plugins/vibe64/plugin.json", import.meta.url), "utf8"));
const ENV = Object.freeze({ APP_PUBLIC_URL: "http://localhost:4000" });
const PLUGIN = atAddress(VIBE64, "https://vibe64.example/mcp");

/** A JSON answer with its session. */
const json = (value) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json", "mcp-session-id": "s-1" } });

/** The app's connection point as a fetch: initialize as any MCP server answers it, `onCall(message)` for each action. */
function standIn(onCall) {
  return async (_url, init = {}) => {
    if ((init.method || "GET") !== "POST") return new Response(null, { status: 200 });
    const message = JSON.parse(init.body);
    if (message.method === "initialize") return json({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-11-25" } });
    if (message.id === undefined) return new Response(null, { status: 202 });
    return onCall(message);
  };
}

const connectorFor = (fetch) =>
  createConnector({ connectorApps: null, env: ENV, sealed: (value) => value, opened: (value) => value, fetch, catalogue: [VIBE64] });

test("a bot reads a returned file as its text, or its address when it has none", () => {
  assert.equal(resultText({ content: [
    { type: "resource", resource: { uri: "file:///notes.md", text: "# Notes" } },
    { type: "resource", resource: { uri: "file:///photo.png", blob: "iVBOR" } },
    { type: "resource", resource: {} }
  ] }), "# Notes\n\n(a file: file:///photo.png)\n\n(a file: no address)");
});

test("a bot reads a link the app returned as its name and address", () => {
  assert.equal(resultText({ content: [
    { type: "resource_link", name: "Release notes", uri: "https://vibe64.example/releases/7" },
    { type: "resource_link", uri: "https://vibe64.example/releases/8" }
  ] }), "Release notes: https://vibe64.example/releases/7\n\nA link: https://vibe64.example/releases/8");
});

test("a bot is told a picture or a sound came, never handed its bytes", () => {
  assert.equal(resultText({ content: [
    { type: "image", data: "iVBOR", mimeType: "image/png" },
    { type: "audio", data: "UklGR", mimeType: "audio/wav" }
  ] }), "(a picture the app sent)\n\n(a sound the app sent)");
});

test("an action's structured answer is read only when it gave nothing else", () => {
  assert.equal(resultText({ content: [], structuredContent: { projects: ["vault"] } }), "{\"projects\":[\"vault\"]}");
  assert.equal(resultText({ content: [{ type: "text", text: "1 project" }], structuredContent: { projects: ["vault"] } }), "1 project");
  assert.equal(resultText({ content: [{ type: "unknown" }] }), "");
});

test("an account of an app reached at each person's own address, with no address, is refused saying how to give one", () => {
  for (const address of [null, ""]) {
    assert.throws(() => atAddress(VIBE64, address), {
      statusCode: 409,
      code: "integrations_connector_address_missing",
      message: "This Vibe64 account has no address: remove it, then add it again with your Vibe64 address.",
      params: { app: "Vibe64" }
    });
  }
});

test("an action the app gives no answer to is refused as the app not answering", async () => {
  const fetch = standIn((message) => json({ jsonrpc: "2.0", id: message.id + 100, result: { content: [] } }));
  await assert.rejects(connectorFor(fetch).call(PLUGIN, { token: "key" }, "list_projects", {}), {
    statusCode: 502,
    code: "integrations_connector_silent",
    message: "Vibe64 didn't answer.",
    params: { app: "Vibe64" }
  });
});

test("an app that needs the person on a page Mercbot won't show is refused, and nothing is shown", async () => {
  const fetch = standIn((message) => json({
    jsonrpc: "2.0",
    id: message.id,
    error: { code: -32042, message: "Confirm first", data: { elicitations: [
      { mode: "url", elicitationId: "e-1", url: "https://elsewhere.example/confirm", message: "Confirm on another site" },
      { mode: "form", elicitationId: "e-2", message: "Type your password here" }
    ] } }
  }));
  const shown = [];
  await assert.rejects(connectorFor(fetch).call(PLUGIN, { token: "key" }, "publish", {}, { onLink: async (link) => shown.push(link) > 0 }), {
    statusCode: 502,
    code: "integrations_connector_link_unshown",
    message: "Vibe64 needs the person on its own page first, and sent no link Mercbot can show.",
    params: { app: "Vibe64" }
  });
  assert.deepEqual(shown, []);
});

test("in staging and production an app's plain http address is refused, even with the test copies' local servers set", () => {
  for (const appEnv of ["staging", "production"]) {
    assert.throws(() => addressOfFor({ APP_ENV: appEnv, MERCBOT_TEST_LOCAL_SERVERS: "1" })(VIBE64, "http://127.0.0.1:4100"), {
      statusCode: 400,
      code: "integrations_connector_address_invalid",
      message: "That isn't a Vibe64 address. Give your Vibe64 workspace's address, such as https://vibe64.example.com."
    }, appEnv);
  }
  assert.equal(addressOfFor({ APP_ENV: "test", MERCBOT_TEST_LOCAL_SERVERS: "1" })(VIBE64, "http://127.0.0.1:4100"), "http://127.0.0.1:4100/mcp",
    "a test copy reaches its stand-in on this machine");
});

// A person's own address is typed by a home member and then reached by the server, so in staging and production an https
// address at a loopback, private, link-local or cloud metadata host is accepted as an address but never connected to:
// the connector's fetch (publicFetch) refuses the host, both finding the sign-in and calling an action. A local server
// counts the connections the loopback one would have opened.
test("in production an https address at a private, loopback, link-local or metadata host is never connected to", async (context) => {
  let connections = 0;
  const listener = net.createServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  context.after(() => listener.close());
  const loopback = `127.0.0.1:${listener.address().port}`;
  const addressOf = addressOfFor({ APP_ENV: "production" });
  const connector = createConnector({
    connectorApps: { queryAll: async () => [] }, env: ENV, sealed: (value) => value, opened: (value) => value, fetch: publicFetch(), catalogue: [VIBE64]
  });
  for (const [typed, host] of [[`https://${loopback}`, "127.0.0.1"], ["https://10.0.0.5", "10.0.0.5"], ["https://169.254.169.254", "169.254.169.254"], ["https://192.168.1.20", "192.168.1.20"]]) {
    const plugin = atAddress(VIBE64, addressOf(VIBE64, typed));
    const own = new URL(plugin.mcp.url).host;
    await assert.rejects(connector.provider(plugin, {}), {
      statusCode: 502,
      code: "integrations_connector_discovery_failed",
      message: `Couldn't reach Vibe64's sign-in at ${own}: ${host} isn't an address on the internet, so Mercbot doesn't connect to it. If that isn't your Vibe64 address, remove this account and add it again with the right one.`
    }, typed);
    await assert.rejects(connector.call(plugin, { token: "key" }, "list_projects", {}), {
      statusCode: 502,
      code: "integrations_connector_unreachable",
      message: "Couldn't reach Vibe64. Try again in a few minutes."
    }, typed);
  }
  assert.equal(connections, 0, "nothing reached the loopback host");
  // An IPv6 loopback names no domain, so it isn't taken as an address at all.
  assert.throws(() => addressOf(VIBE64, "https://[::1]"), { statusCode: 400, code: "integrations_connector_address_invalid" });
});

// CompAS serves its MCP at a workspace's own address (POST /api/w/:workspaceSlug/mcp): a person gives that address, as
// CompAS shows it. Only its server's bare address names no workspace, so it's explained, not guessed at.
const COMPAS = JSON.parse(readFileSync(new URL("../../plugins/compas/plugin.json", import.meta.url), "utf8"));

test("a CompAS workspace's MCP address is kept as given, and its bare server address is explained, never guessed at", () => {
  const addressOf = addressOfFor({ APP_ENV: "production" });
  assert.equal(addressOf(COMPAS, "https://compas.example.com/api/w/your-workspace/mcp"), "https://compas.example.com/api/w/your-workspace/mcp");
  assert.equal(addressOf(COMPAS, "compas.example.com/api/w/ship-ops/mcp"), "https://compas.example.com/api/w/ship-ops/mcp");
  for (const bare of ["https://compas.example.com", "compas.example.com/"]) {
    assert.throws(() => addressOf(COMPAS, bare), {
      statusCode: 400,
      code: "integrations_connector_address_invalid",
      message: "That's CompAS's own address, not a workspace's. Give your CompAS workspace's MCP address, such as https://compas.example.com/api/w/your-workspace/mcp."
    }, bare);
  }
  assert.equal(addressOf(VIBE64, "https://vibe64.example.com"), "https://vibe64.example.com/mcp", "an app with its own path still adds it to a bare address");
});
