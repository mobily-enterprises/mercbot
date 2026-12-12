import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { pageHeaders } from "../../packages/files/src/server/pageHeaders.js";
import { registerPageRoutes } from "../../packages/files/src/server/pageRoutes.js";
import { createPages } from "../../packages/files/src/server/pages.js";
import { registeredRoutes } from "../support/routeStandIn.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// Pages' routes for people in the page's home (D-74), asked for what isn't there or isn't right: a bot the home doesn't
// hold, a path that isn't a page's, ticks that aren't a checklist's, a version that isn't one; and the standalone copy's
// download, which opens nowhere on Mercbot's own address and runs no scripts.

const BASE = "/api/w/:workspaceSlug/bots/:botId/pages";
const PAGE = "/files/bot/Pages/Party night.html";

/**
 * The page routes on a store of the test's own, with Party night.html in bot 2's pages; the home holds bot 2 alone
 * (records.directory answers no bot for any other id). `ticked` keeps what reached pages.tick.
 */
async function pageRoutes(context) {
  const store = fileStoreIn(await tempFolder(context, "mb-page-routes-"));
  const real = await store.resolve(store.botPlace({ homeId: "1", botId: "2" }), PAGE);
  await mkdir(path.dirname(real), { recursive: true });
  await writeFile(real, "<h1>Party</h1><p>Saturday.</p>");
  const pages = createPages({ store, resources: { pageVersions: {} }, systemContext: () => ({ forWorkspace: () => ({}) }), env: { AUTH_LOCAL_SESSION_SECRET: "page-routes-test-secret-0123456789" } });
  const ticked = [];
  const asked = [];
  const directory = {
    findBot: async (botId) => {
      asked.push(botId);
      return botId === "2" ? { id: "2", name: "Tripbot" } : null;
    }
  };
  const routes = registeredRoutes((http) => registerPageRoutes(http, { pages: { ...pages, tick: async (page) => (ticked.push(page), { ok: true }) }, directory }));
  /** Calls a route as Anna in home 1: its status (200 unless it said), body and headers. */
  async function call(method, route, { botId = "2", query = {}, body = undefined } = {}) {
    const answer = { status: 200, headers: {} };
    const reply = {
      code: (status) => ((answer.status = status), reply),
      headers: (headers) => (Object.assign(answer.headers, headers), reply),
      send: (sent) => ((answer.body = sent), reply)
    };
    const request = { params: { workspaceSlug: "home-1", botId }, query, body, workspace: { id: "1" }, user: { id: "7" }, callOptions: async () => ({}) };
    await routes.get(`${method} ${BASE}${route}`).handler(request, reply);
    return answer;
  }
  return { call, ticked, asked };
}

const refusal = (status, error, code) => ({ status, body: { error, code, params: {} } });
const said = ({ status, body }) => ({ status, body });

test("a bot the home doesn't hold, or an id that isn't one, is a 404 for every page route", async (context) => {
  const { call, asked } = await pageRoutes(context);
  const notHere = refusal(404, "Bot not found.", "files_bot_not_found");
  assert.deepEqual(said(await call("GET", "/frame", { botId: "9", query: { path: PAGE } })), notHere);
  assert.deepEqual(said(await call("POST", "/ticks", { botId: "9", body: { path: PAGE, items: [{ tick: 0, done: true }] } })), notHere);
  assert.deepEqual(said(await call("GET", "/versions", { botId: "9", query: { path: PAGE } })), notHere);
  assert.deepEqual(said(await call("POST", "/restore", { botId: "9", body: { path: PAGE, versionId: "3" } })), notHere);
  assert.deepEqual(said(await call("GET", "/copy", { botId: "9", query: { path: PAGE } })), notHere);
  assert.deepEqual(said(await call("GET", "/frame", { botId: "2x", query: { path: PAGE } })), notHere);
  assert.deepEqual(asked, ["9", "9", "9", "9", "9"], "an id that isn't one is never looked for");
});

test("a path that isn't a page's is a 404 for every page route", async (context) => {
  const { call } = await pageRoutes(context);
  const notAPage = refusal(404, "This page isn't here.", "files_page_not_found");
  for (const pagePath of ["/files/bot/notes.txt", "/files/bot/Pages/../secret.html", "/files/chat/Pages/party.html", undefined]) {
    assert.deepEqual(said(await call("GET", "/frame", { query: { path: pagePath } })), notAPage, `frame ${pagePath}`);
    assert.deepEqual(said(await call("POST", "/ticks", { body: { path: pagePath, items: [{ tick: 0, done: true }] } })), notAPage, `ticks ${pagePath}`);
    assert.deepEqual(said(await call("GET", "/copy", { query: { path: pagePath } })), notAPage, `copy ${pagePath}`);
  }
});

test("ticks that aren't a checklist's are refused: none, more than 500, a tick past 9999 or below 0, or done that isn't true or false", async (context) => {
  const { call, ticked } = await pageRoutes(context);
  const wrong = refusal(400, "Those ticks aren't right.", "files_page_ticks_invalid");
  const many = (count) => Array.from({ length: count }, (_, tick) => ({ tick, done: true }));
  for (const [items, why] of [
    [[], "none"],
    [undefined, "no list"],
    [many(501), "501 ticks"],
    [[{ tick: 10000, done: true }], "tick 10000"],
    [[{ tick: -1, done: true }], "tick -1"],
    [[{ tick: 1.5, done: true }], "tick 1.5"],
    [[{ tick: 3, done: "yes" }], "done 'yes'"],
    [[{ tick: 3 }], "no done"]
  ]) {
    assert.deepEqual(said(await call("POST", "/ticks", { body: { path: PAGE, items } })), wrong, why);
  }
  assert.deepEqual(ticked, [], "none reached the page");
  assert.deepEqual(said(await call("POST", "/ticks", { body: { path: PAGE, items: [...many(499), { tick: 9999, done: false }] } })), { status: 200, body: { ok: true } });
  assert.equal(ticked.length, 1);
  assert.equal(ticked[0].items.length, 500, "500 ticks, the last at 9999, are a checklist's");
  assert.deepEqual(ticked[0].items.at(-1), { tick: 9999, done: false });
});

test("a version that isn't a number is a 404 without being looked for", async (context) => {
  const { call } = await pageRoutes(context);
  const notThere = refusal(404, "That version isn't there.", "files_page_version_not_found");
  for (const versionId of ["abc", "", "3.5", undefined]) {
    assert.deepEqual(said(await call("POST", "/restore", { body: { path: PAGE, versionId } })), notThere, `version ${versionId}`);
  }
});

test("a standalone copy downloads as an attachment named for its page, under the policy that runs no scripts", async (context) => {
  const { call } = await pageRoutes(context);
  const copy = await call("GET", "/copy", { query: { path: PAGE } });
  assert.equal(copy.status, 200);
  assert.deepEqual(copy.headers, {
    ...pageHeaders({ scripts: false }),
    "content-type": "text/html; charset=utf-8",
    "content-disposition": "attachment; filename*=UTF-8''Party%20night.html"
  });
  assert.match(copy.headers["content-security-policy"], /(^|; )script-src 'none'(;|$)/u);
  assert.match(copy.body, /<h1>Party<\/h1><p>Saturday\.<\/p>/u);
});
