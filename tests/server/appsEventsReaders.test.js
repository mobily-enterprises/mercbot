import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { registerRoutes } from "../../packages/apps/src/server/registerRoutes.js";
import { registeredRoutes } from "../support/routeStandIn.mjs";

// The apps-events stream says which of the home's tables changed, for open views (D-55): a member hears only of the
// tables they may read (D-138), so a private table's changes, and its id, never reach those it is closed to.

const TABLES = [
  { id: "1", key: "notes", access: null, fields: [] },
  { id: "2", key: "salaries", access: { read: "managers", change: "managers", people: [] }, fields: [] }
];

/** Kim's (person 7, a member of home 3) open stream: what it is written, and the home's notices to send it. */
async function kimsStream(t) {
  let heard = null;
  const notices = { subscribe: (_kind, _id, send) => ((heard = send), () => {}), onMissed: () => () => {} };
  const asked = [];
  const appsRuntime = {
    registry: { loadTables: async () => TABLES },
    gate: { canReach: async (ctx, table, mode) => (asked.push([ctx.userId, table.key, mode]), table.access === null) }
  };
  const handler = registeredRoutes((http) => registerRoutes(http, { appsRuntime, notices, streams: new Set() }))
    .get("GET /api/w/:workspaceSlug/apps-events").handler;
  t.mock.method(globalThis, "setInterval", () => ({}));
  t.mock.method(globalThis, "clearInterval", () => {});
  const raw = Object.assign(new EventEmitter(), { destroyed: false });
  const written = [];
  const res = { writableEnded: false, writeHead: () => {}, write: (text) => written.push(text) };
  const request = {
    raw,
    params: { workspaceSlug: "home-3" },
    query: {},
    user: { id: "7" },
    workspace: { id: "3", slug: "home-3" },
    membership: { roleSid: "member" },
    permissions: [],
    callOptions: async () => ({})
  };
  await handler(request, { raw: res, hijack() {} });
  /** The home's notice sent, and what the stream wrote of it once it was checked. */
  const send = async (event) => {
    const before = written.length;
    heard(event);
    await new Promise((resolve) => setImmediate(resolve));
    return written.slice(before);
  };
  return { send, asked };
}

test("a member's apps-events stream says nothing of a table that is private to others", async (t) => {
  const { send, asked } = await kimsStream(t);
  assert.deepEqual(await send({ tables: ["2"] }), []);
  assert.deepEqual(asked, [[7, "salaries", "read"]]);
});

test("a member's apps-events stream says a table they may read changed, as the notice said it", async (t) => {
  const { send } = await kimsStream(t);
  assert.deepEqual(await send({ tables: ["1"] }), ['event: data\ndata: {"tables":["1"]}\n\n']);
});

// Each stream holds a notices subscription and checks its tables at every change, so one person keeps a few open on a
// server (one a page), 8 at most: one more is refused 429 while they are open, and closing one makes room.
test("one person's apps-events streams past the most a server keeps are refused until one closes", async (t) => {
  t.mock.method(globalThis, "setInterval", () => ({}));
  t.mock.method(globalThis, "clearInterval", () => {});
  const subscribed = [];
  const notices = { subscribe: (_kind, _id, send) => (subscribed.push(send), () => subscribed.splice(subscribed.indexOf(send), 1)), onMissed: () => () => {} };
  const appsRuntime = { registry: { loadTables: async () => TABLES }, gate: { canReach: async () => true } };
  const handler = registeredRoutes((http) => registerRoutes(http, { appsRuntime, notices, streams: new Set() }))
    .get("GET /api/w/:workspaceSlug/apps-events").handler;
  /** Person `userId` of home 3 opens a stream: its page (`raw`, which closes it) and what it was answered. */
  const open = async (userId) => {
    const raw = Object.assign(new EventEmitter(), { destroyed: false });
    const answered = { status: 200, body: null };
    const res = { writableEnded: false, writeHead: () => {}, write: () => {} };
    const reply = { raw: res, hijack() {}, code(status) { answered.status = status; return reply; }, send(body) { answered.body = body; return reply; } };
    const request = { raw, params: { workspaceSlug: "home-3" }, query: {}, user: { id: userId }, workspace: { id: "3", slug: "home-3" }, membership: { roleSid: "member" }, permissions: [], callOptions: async () => ({}) };
    await handler(request, reply);
    return { raw, answered };
  };
  const kims = [];
  for (let page = 0; page < 8; page += 1) kims.push(await open("7"));
  assert.deepEqual(kims.map(({ answered }) => answered.status), Array(8).fill(200));
  const refused = await open("7");
  assert.deepEqual(refused.answered, { status: 429, body: { error: "You have 8 pages open on this home's live data: close one, then reload this page.", code: "apps_events_too_many" } });
  assert.equal(subscribed.length, 8, "the refused stream subscribes to nothing");
  assert.equal((await open("8")).answered.status, 200, "another person's stream is theirs to open");
  kims[0].raw.emit("close");
  assert.equal((await open("7")).answered.status, 200, "a closed page makes room");
  assert.equal((await open("7")).answered.status, 429);
});

// A stream that fails as it starts (its page gone, so the first write throws) gives its place back: eight such never
// keep the person's next page out.
test("an apps-events stream that fails before it starts gives its place back and holds nothing", async (t) => {
  t.mock.method(globalThis, "setInterval", () => ({}));
  t.mock.method(globalThis, "clearInterval", () => {});
  const subscribed = new Set();
  const notices = {
    subscribe: () => {
      const subscription = {};
      subscribed.add(subscription);
      return () => subscribed.delete(subscription);
    },
    onMissed: () => () => {}
  };
  const appsRuntime = { registry: { loadTables: async () => TABLES }, gate: { canReach: async () => true } };
  const handler = registeredRoutes((http) => registerRoutes(http, { appsRuntime, notices, streams: new Set() }))
    .get("GET /api/w/:workspaceSlug/apps-events").handler;
  /** A page of person 7 opening the stream, its socket already gone when `failing`: what it was answered. */
  const page = async ({ failing = false } = {}) => {
    const raw = Object.assign(new EventEmitter(), { destroyed: false });
    const answered = { status: 200 };
    const res = {
      writableEnded: false,
      writeHead: () => {},
      write: () => {
        if (failing) throw new Error("write after end");
      }
    };
    const reply = { raw: res, hijack() {}, code(status) { answered.status = status; return reply; }, send() { return reply; } };
    const request = { raw, params: { workspaceSlug: "home-3" }, query: {}, user: { id: "7" }, workspace: { id: "3", slug: "home-3" }, membership: { roleSid: "member" }, permissions: [], callOptions: async () => ({}) };
    await handler(request, reply);
    return answered;
  };
  for (let at = 0; at < 8; at += 1) await assert.rejects(page({ failing: true }), { message: "write after end" });
  assert.equal(subscribed.size, 0, "a stream that never started holds no subscription");
  assert.equal((await page()).status, 200, "the failed ones gave their places back");
});
