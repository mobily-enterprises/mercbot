import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { ownPageThroughVite } from "../../server/lib/vitePage.js";

// In development Vite serves the page and hands the API what it asks (vite.config.mjs `server.proxy`). The API takes
// what changes something, and every websocket, only from Mercbot's own page (packages/single-user's gate), so what
// Vite's own page sends goes on as from the API's own address, on every proxied path and websockets too; anything
// else keeps its Origin, which the gate then refuses.

const API = "http://127.0.0.1:41234";

/** Vite's proxy entries, as vite.config.mjs and a package's own (one with a configure of its own) give them. */
function proxyEntries(configured) {
  return {
    "/api": { target: API, changeOrigin: true, ws: true },
    "/socket.io": { target: API, ws: true, configure: (proxy, options) => configured.push([proxy, options]) }
  };
}

/** Each entry's proxy, as Vite makes it and hands it to the entry's configure: what it hands on goes through these. */
function configured(entries) {
  return Object.fromEntries(Object.entries(entries).map(([path, entry]) => {
    const proxy = new EventEmitter();
    entry.configure(proxy, entry);
    return [path, proxy];
  }));
}

/** The request the proxy hands on, as http-proxy's: the headers it sets. */
function handedOn() {
  const headers = {};
  return { headers, setHeader: (name, value) => (headers[name] = value) };
}

const fromPage = (origin, host) => ({ headers: { origin, host } });

test("what Vite's own page sends reaches the API as from the API's address, on every proxied path", () => {
  const entries = proxyEntries([]);
  ownPageThroughVite(`${API}/`).config({ server: { proxy: entries } });
  for (const [path, proxy] of Object.entries(configured(entries))) {
    const request = handedOn();
    proxy.emit("proxyReq", request, fromPage("https://127.0.0.1:3003", "127.0.0.1:3003"));
    assert.deepEqual(request.headers, { origin: API }, path);
  }
});

test("a websocket from Vite's own page reaches the API as from the API's address", () => {
  const entries = proxyEntries([]);
  ownPageThroughVite(API).config({ server: { proxy: entries } });
  for (const [path, proxy] of Object.entries(configured(entries))) {
    const request = handedOn();
    proxy.emit("proxyReqWs", request, fromPage("http://127.0.0.1:3001", "127.0.0.1:3001"));
    assert.deepEqual(request.headers, { origin: API }, path);
  }
});

test("what another page sends through Vite keeps its own Origin", () => {
  const entries = proxyEntries([]);
  ownPageThroughVite(API).config({ server: { proxy: entries } });
  for (const [path, proxy] of Object.entries(configured(entries))) {
    for (const event of ["proxyReq", "proxyReqWs"]) {
      const request = handedOn();
      proxy.emit(event, request, fromPage("https://evil.example", "127.0.0.1:3003"));
      assert.deepEqual(request.headers, {}, `${path} ${event}`);
    }
  }
});

test("a proxy entry's own configure still runs, with its proxy and options", () => {
  const calls = [];
  const entries = proxyEntries(calls);
  ownPageThroughVite(API).config({ server: { proxy: entries } });
  const proxies = configured(entries);
  assert.deepEqual(calls, [[proxies["/socket.io"], entries["/socket.io"]]]);
});

test("the Origin is changed only while Vite serves, never in a build", () => {
  assert.equal(ownPageThroughVite(API).apply, "serve");
});

test("the proxy entries other plugins add are covered too, as this plugin's config runs after theirs", () => {
  // JSKIT's client bootstrap plugin (vite.config.mjs) adds the packages' entries, Socket.IO's among them, in its config.
  assert.equal(ownPageThroughVite(API).enforce, "post");
});
