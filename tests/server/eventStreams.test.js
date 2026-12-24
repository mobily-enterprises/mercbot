import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import http from "node:http";
import test from "node:test";
import { registerRoutes as registerAppsRoutes } from "../../packages/apps/src/server/registerRoutes.js";
import { registerRoutes as registerBotsRoutes } from "../../packages/bots/src/server/registerRoutes.js";
import { registerRoutes as registerComputerRoutes } from "../../packages/computer/src/server/registerRoutes.js";
import { registeredRoutes } from "../support/routeStandIn.mjs";

// The live streams (bots' events, apps' table changes, a computer's state) stop with their page: they unsubscribe,
// leave the server's streams and clear their keep-alive, whether the page goes while the stream runs or while the
// request was still being checked. One that missed its page's close kept writing to it every 20 seconds for the life
// of the server, and kept a development server from stopping.

const STREAMS = [
  {
    route: "GET /api/w/:workspaceSlug/bot-events",
    register: (http, deps) => registerBotsRoutes(http, { bots: {}, approvals: {}, meter: {}, records: {}, ...deps }),
    // The person's own news, and the home's that its apps changed (D-35, 2026-12-07).
    hears: [["bots", "7"], ["home-apps", "3"]]
  },
  {
    route: "GET /api/w/:workspaceSlug/apps-events",
    register: (http, deps) => registerAppsRoutes(http, { appsRuntime: {}, ...deps }),
    hears: [["apps-data", "3"]]
  },
  {
    // The computer of a chat (D-197).
    route: "GET /api/w/:workspaceSlug/chats/:chatId/computer/stream",
    register: (http, { notices, streams }) => registerComputerRoutes(http, {
      computer: { subscribe: (computerId, send) => notices.subscribe("computer", computerId, send) },
      files: {},
      records: {
        directory: {
          computerOf: async (chatId) => ({ chatId, computerId: chatId, chatKind: "public", workspaceId: "3" })
        },
        chats: {}
      },
      streams,
      meter: {}
    }),
    hears: [["computer", "4"]]
  }
];

/** A request's close, listened for as the routes do: `once` would also listen for errors, and so see the abort as one. */
const closeOf = (raw) => new Promise((resolve) => raw.once("close", resolve));

/** The request a route is handed, for a page of person 7 in home 3. */
const requestOf = (raw) => ({
  raw,
  params: { workspaceSlug: "home-3", chatId: "4" },
  query: {},
  user: { id: "7" },
  workspace: { id: "3", slug: "home-3" },
  membership: { roleSid: "member" },
  permissions: [],
  callOptions: async () => ({})
});

/** The reply a route is handed: a stream hijacks it and writes to its raw response. */
function replyOf(res) {
  const reply = {
    raw: res,
    hijack() {},
    code() {
      return reply;
    },
    send() {
      return reply;
    }
  };
  return reply;
}

/** The route's handler on a real server, with what it subscribed to and the keep-alives it left. */
async function streamOn(t, { route, register }) {
  const streams = new Set();
  const subscriptions = [];
  const notices = {
    subscribe(kind, id) {
      const subscription = { kind, id, ended: false };
      subscriptions.push(subscription);
      return () => {
        subscription.ended = true;
      };
    },
    onMissed: () => () => {}
  };
  const handler = registeredRoutes((http) => register(http, { notices, streams })).get(route)?.handler;
  assert.ok(handler, `${route} is a route`);

  const keepAlives = new Set();
  t.mock.method(globalThis, "setInterval", (_work, ms) => {
    const timer = { ms };
    keepAlives.add(timer);
    return timer;
  });
  t.mock.method(globalThis, "clearInterval", (timer) => keepAlives.delete(timer));

  let arrived;
  const arrivals = new Promise((resolve) => {
    arrived = resolve;
  });
  const server = http.createServer((raw, res) => arrived({ raw, res }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const client = http.get({ host: "127.0.0.1", port: server.address().port, path: "/api/w/home-3/chats/4/computer/stream" });
  client.on("error", () => {});

  const { raw, res } = await arrivals;
  return { answer: () => handler(requestOf(raw), replyOf(res)), client, raw, streams, subscriptions, keepAlives };
}

for (const stream of STREAMS) {
  test(`${stream.route} stops when its page goes while it runs`, async (t) => {
    const { answer, client, raw, streams, subscriptions, keepAlives } = await streamOn(t, stream);
    await answer();
    assert.equal(streams.size, 1);
    assert.deepEqual([...keepAlives].map((timer) => timer.ms), [20000], "one keep-alive, every 20 seconds");
    assert.deepEqual(subscriptions.map(({ kind, id, ended }) => [kind, String(id), ended]), stream.hears.map((heard) => [...heard, false]));

    const closed = closeOf(raw);
    client.destroy();
    await closed;
    assert.equal(streams.size, 0);
    assert.equal(keepAlives.size, 0);
    assert.deepEqual(subscriptions.map(({ ended }) => ended), stream.hears.map(() => true));
  });

  test(`${stream.route} stops at once when its page went while the request was checked`, async (t) => {
    const { answer, client, raw, streams, subscriptions, keepAlives } = await streamOn(t, stream);
    const closed = closeOf(raw);
    client.destroy();
    await closed;

    await answer();
    assert.equal(streams.size, 0);
    assert.equal(keepAlives.size, 0);
    assert.deepEqual(subscriptions.map(({ ended }) => ended), stream.hears.map(() => true));
  });
}

// Notices the server may have missed (its listening connection was replaced, notices.js) end every page's stream open
// then, so each page connects again and catches up (useChatEvents.js); a stream opened after stays until the next time.
test("GET /api/w/:workspaceSlug/bot-events ends the streams open when notices may have been missed", async (t) => {
  const streams = new Set();
  const missedListeners = [];
  const notices = {
    subscribe: () => () => {},
    onMissed(listener) {
      missedListeners.push(listener);
      return () => {};
    }
  };
  const handler = registeredRoutes((http) => registerBotsRoutes(http, { bots: {}, approvals: {}, meter: {}, records: {}, notices, streams }))
    .get("GET /api/w/:workspaceSlug/bot-events")?.handler;
  const server = http.createServer((raw, res) => handler(requestOf(raw), replyOf(res)));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const missed = () => {
    for (const listener of missedListeners) listener();
  };
  /** A page's stream, as the page sees it: whether the server has ended it. */
  const open = async () => {
    const client = http.get({ host: "127.0.0.1", port: server.address().port, path: "/api/w/home-3/bot-events" });
    client.on("error", () => {});
    const [response] = await once(client, "response");
    const page = { ended: false, end: once(response, "end") };
    response.on("end", () => {
      page.ended = true;
    });
    response.resume();
    return page;
  };

  const first = await open();
  assert.equal(missedListeners.length, 1, "the route hears when notices may have been missed");
  missed();
  await first.end;

  const second = await open();
  const third = await open();
  // The window in which a stream opened after the missed notices must not end: the route ends streams as it hears
  // missed(), so an end would reach the page within a few turns of the event loop over the loopback socket; no time passes.
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([second.ended, third.ended], [false, false], "a stream opened after stays open");
  assert.equal(missedListeners.length, 1, "heard once, however many streams open");

  missed();
  await Promise.all([second.end, third.end]);
});

// The home's news that its apps changed (D-35, 2026-12-07), one notice keyed by the home, reaches each page of each
// person in it on their bot events, as an `apps` event naming the app and its live version.
test("GET /api/w/:workspaceSlug/bot-events sends the page the home's apps news as an apps event", async (t) => {
  const listeners = new Map();
  const notices = {
    subscribe(kind, id, listener) {
      listeners.set(`${kind}:${id}`, listener);
      return () => listeners.delete(`${kind}:${id}`);
    },
    onMissed: () => () => {}
  };
  const handler = registeredRoutes((http) => registerBotsRoutes(http, { bots: {}, approvals: {}, meter: {}, records: {}, notices, streams: new Set() }))
    .get("GET /api/w/:workspaceSlug/bot-events")?.handler;
  const server = http.createServer((raw, res) => handler(requestOf(raw), replyOf(res)));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const client = http.get({ host: "127.0.0.1", port: server.address().port, path: "/api/w/home-3/bot-events" });
  client.on("error", () => {});
  const [response] = await once(client, "response");
  response.setEncoding("utf8");
  let text = "";
  response.on("data", (chunk) => (text += chunk));
  await once(response, "data");
  listeners.get("home-apps:3")({ type: "apps", slug: "notes", liveVersionId: "9" });
  while (!text.includes("event: apps")) await once(response, "data");
  assert.equal(text, ': connected\n\nevent: apps\ndata: {"slug":"notes","liveVersionId":"9"}\n\n');
  client.destroy();
});

// Each stream holds subscriptions and a keep-alive while its page is open, so one person keeps a few open on a server
// (one a page), 8 at most, as apps-events does: one more is refused 429 while they are open, and closing one makes room.
const CAPPED = [
  [STREAMS[0], { error: "You have 8 pages open on this home's chats: close one, then reload this page.", code: "bots_events_too_many" }],
  [STREAMS[2], { error: "You have 8 computers' screens open in this home: close one, then reload this page.", code: "computer_streams_too_many" }]
];
for (const [stream, busy] of CAPPED) {
  test(`one person's ${stream.route} streams past the most a server keeps are refused until one closes`, async (t) => {
    t.mock.method(globalThis, "setInterval", () => ({}));
    t.mock.method(globalThis, "clearInterval", () => {});
    const open = new Set();
    const notices = {
      subscribe: () => {
        const subscription = {};
        open.add(subscription);
        return () => open.delete(subscription);
      },
      onMissed: () => () => {}
    };
    const handler = registeredRoutes((http) => stream.register(http, { notices, streams: new Set() })).get(stream.route).handler;
    /** Person `userId` of home 3 opens a stream: its page (`raw`, which closes it) and what it was answered. */
    const page = async (userId) => {
      const raw = Object.assign(new EventEmitter(), { destroyed: false });
      const answered = { status: 200, body: null };
      const res = { writableEnded: false, writeHead: () => {}, write: () => {} };
      const reply = { raw: res, hijack() {}, code(status) { answered.status = status; return reply; }, send(body) { answered.body = body; return reply; } };
      await handler({ ...requestOf(raw), user: { id: userId } }, reply);
      return { raw, answered };
    };
    const kims = [];
    for (let at = 0; at < 8; at += 1) kims.push(await page("7"));
    assert.deepEqual(kims.map(({ answered }) => answered.status), Array(8).fill(200));
    const subscribed = open.size;
    assert.deepEqual((await page("7")).answered, { status: 429, body: busy });
    assert.equal(open.size, subscribed, "the refused stream subscribes to nothing");
    assert.equal((await page("8")).answered.status, 200, "another person's stream is theirs to open");
    kims[0].raw.emit("close");
    assert.equal((await page("7")).answered.status, 200, "a closed page makes room");
    assert.equal((await page("7")).answered.status, 429);
  });
}

// A bot-events stream that fails as it starts (its page gone, so the first write throws) gives its place back: eight such
// never keep the person's next page out.
test("a bot-events stream that fails before it starts gives its place back and holds nothing", async (t) => {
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
  const handler = registeredRoutes((http) => STREAMS[0].register(http, { notices, streams: new Set() })).get(STREAMS[0].route).handler;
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
    await handler(requestOf(raw), reply);
    return answered;
  };
  for (let at = 0; at < 8; at += 1) await assert.rejects(page({ failing: true }), { message: "write after end" });
  assert.equal(subscribed.size, 0, "a stream that never started holds no subscription");
  assert.equal((await page()).status, 200, "the failed ones gave their places back");
});

// A computer's stream that fails as it starts (its page gone, so writing its head throws) gives its place back, as
// bot-events does: eight such never keep the person's next screen out.
test("a computer's stream that fails before it starts gives its place back and holds nothing", async (t) => {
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
  const streams = new Set();
  const handler = registeredRoutes((http) => STREAMS[2].register(http, { notices, streams })).get(STREAMS[2].route).handler;
  /** A page of person 7 opening the stream, its socket already gone when `failing`: what it was answered. */
  const page = async ({ failing = false } = {}) => {
    const raw = Object.assign(new EventEmitter(), { destroyed: false });
    const answered = { status: 200 };
    const res = {
      writableEnded: false,
      writeHead: () => {
        if (failing) throw new Error("write after end");
      },
      write: () => {}
    };
    const reply = { raw: res, hijack() {}, code(status) { answered.status = status; return reply; }, send() { return reply; } };
    await handler(requestOf(raw), reply);
    return answered;
  };
  for (let at = 0; at < 8; at += 1) await assert.rejects(page({ failing: true }), { message: "write after end" });
  assert.deepEqual({ subscribed: subscribed.size, streams: streams.size }, { subscribed: 0, streams: 0 }, "a stream that never started holds nothing");
  assert.equal((await page()).status, 200, "the failed ones gave their places back");
});
