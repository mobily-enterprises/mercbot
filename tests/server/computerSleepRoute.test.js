import assert from "node:assert/strict";
import test from "node:test";
import { registerRoutes } from "../../packages/computer/src/server/registerRoutes.js";
import { createComputerRecords } from "../../packages/computer/src/server/computerRecords.js";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";

// A chat's computer turned off from the app: by anyone who can open the chat, as waking it is, refused while someone
// else drives it. Turned off by a person, it's marked so (chat_computers.off_by, off_at), and nothing wakes it by itself
// again (a live view's wake on showing it, or after it stopped): only a person's Turn on or the bot's own work, which
// clear the mark.

const SLEEP = "POST /api/w/:workspaceSlug/chats/:chatId/computer/sleep";
const WAKE = "POST /api/w/:workspaceSlug/chats/:chatId/computer/wake";
const FOUND = Object.freeze({ computerId: "5", chatId: "5", chatKind: "private", workspaceId: "3", archived: false });
const OFF = Object.freeze({ userId: "7", at: "2026-12-22T10:00:00.000Z" });

/**
 * The computer's routes on a stand-in computer whose status is `status`, for the person `userId` in a chat they can open
 * (`found`); `done` lists what the computer was asked, in order.
 */
function routes({ status, found = FOUND, userId = "7", sleepFails = null }) {
  const done = [];
  let current = { url: "", error: "", control: null, off: null, ...status };
  const computer = {
    status: async () => current,
    sleep: async (id) => {
      done.push(["sleep", id]);
      if (sleepFails) throw sleepFails;
      current = { ...current, state: "asleep", control: null };
    },
    wake: async (id) => {
      done.push(["wake", id]);
    },
    markOff: async (id, by) => {
      done.push(["markOff", id, by]);
      current = { ...current, off: by == null ? null : { ...OFF, userId: by } };
    }
  };
  const registered = registeredRoutes((http) => registerRoutes(http, {
    computer,
    files: { store: {} },
    records: { directory: { computerOf: async () => found }, chats: {} },
    streams: new Set(),
    meter: { pausedMessage: async () => "" }
  }));
  const call = (route, body = {}) => callRoute(registered.get(route).handler, {
    workspace: { id: "3" }, user: { id: userId }, permissions: [], headers: {}, body, query: {},
    params: { chatId: "5" }, callOptions: async () => ({})
  }, { status: 200 });
  return { call, done };
}

test("turning off a chat's computer the person can't open is a 404, and nothing is turned off", async () => {
  const { call, done } = routes({ status: { state: "awake" }, found: null });
  assert.deepEqual(await call(SLEEP), { status: 404, body: { error: "That computer isn't here.", code: "computer_not_found" } });
  assert.deepEqual(done, []);
});

test("turning off a computer someone else is driving is refused, naming them, and it stays on", async () => {
  const { call, done } = routes({ status: { state: "awake", control: { userId: "9", name: "Carla", since: "2026-12-22T09:00:00.000Z" } } });
  assert.deepEqual(await call(SLEEP), {
    status: 409,
    body: { error: "Carla is using the computer. Wait until they hand it back.", code: "computer_driven" }
  });
  assert.deepEqual(done, []);
});

test("a person turns off a computer that's on: it goes to sleep, marked turned off by them", async () => {
  const { call, done } = routes({ status: { state: "awake" } });
  assert.deepEqual(await call(SLEEP), {
    status: 200,
    body: { state: "asleep", url: "", error: "", control: null, off: OFF }
  });
  assert.deepEqual(done, [["markOff", "5", "7"], ["sleep", "5"]]);
});

test("the person driving the computer can turn it off themselves", async () => {
  const { call, done } = routes({ status: { state: "awake", control: { userId: "7", name: "Ann", since: "2026-12-22T09:00:00.000Z" } } });
  assert.equal((await call(SLEEP)).status, 200);
  assert.deepEqual(done, [["markOff", "5", "7"], ["sleep", "5"]]);
});

test("a computer marked off before it sleeps, so no screen wakes it as it goes, is unmarked when its sleep fails", async () => {
  const failure = new Error("The server running this computer didn't answer.");
  const { call, done } = routes({ status: { state: "awake" }, sleepFails: failure });
  await assert.rejects(call(SLEEP), failure);
  assert.deepEqual(done, [["markOff", "5", "7"], ["sleep", "5"], ["markOff", "5", null]]);
});

test("turning off a computer that's already asleep only marks it", async () => {
  const { call, done } = routes({ status: { state: "asleep" } });
  assert.equal((await call(SLEEP)).status, 200);
  assert.deepEqual(done, [["markOff", "5", "7"]]);
});

test("a screen's own wake of a computer a person turned off doesn't wake it, and answers it's off", async () => {
  const { call, done } = routes({ status: { state: "asleep", off: OFF } });
  assert.deepEqual(await call(WAKE, { auto: true }), {
    status: 200,
    body: { state: "asleep", url: "", error: "", control: null, off: OFF }
  });
  assert.deepEqual(done, []);
});

test("a person's Turn on wakes a computer turned off, its mark cleared", async () => {
  const { call, done } = routes({ status: { state: "asleep", off: OFF } });
  assert.equal((await call(WAKE)).status, 200);
  assert.deepEqual(done, [["markOff", "5", null], ["wake", "5"]]);
});

test("a screen's own wake of a computer nobody turned off wakes it", async () => {
  const { call, done } = routes({ status: { state: "asleep" } });
  assert.equal((await call(WAKE, { auto: true })).status, 200);
  assert.deepEqual(done, [["wake", "5"]]);
});

/** createComputerRecords on a stand-in chat_computers holding `row` (computer 5, run by live server "s1"). */
function recordsWith(row) {
  const rows = new Map([["5", { ...row }]]);
  const pick = (found, fields) => (found ? Object.fromEntries(["id", ...fields].map((field) => [field, found[field] ?? null])) : null);
  const chatComputers = {
    withTransaction: async (_options, work) => work({}),
    lock: async (id, { fields }) => pick(rows.get(id), fields),
    get: async (id, { fields }) => pick(rows.get(id), fields),
    patch: async (id, changes) => {
      if (rows.has(id)) rows.set(id, { ...rows.get(id), ...changes });
    }
  };
  const mercbotServers = { queryAll: async () => [{ id: "s1", url: "http://s1" }] };
  const records = createComputerRecords({
    resources: { chatComputers, chatBrowserState: {}, chatComputerTickets: {}, mercbotServers, mercbotSettings: {} },
    system: () => ({ context: {} }),
    homeOf: async () => "3"
  });
  return { records, row: () => rows.get("5") };
}

test("the mark a person's Turn off leaves is read with the computer, and cleared again", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse(OFF.at) });
  const { records, row } = recordsWith({ serverId: "s1", state: "asleep", url: "", error: "" });
  await records.markOff("5", "7");
  assert.equal(row().offBy, "7");
  assert.deepEqual((await records.stateOf("5")).off, OFF);
  await records.markOff("5", null);
  assert.deepEqual(await records.stateOf("5").then((found) => found.off), null);
});

test("a computer turned off that starts again (a Turn on, or its bot's work) loses its mark", async () => {
  const { records, row } = recordsWith({ serverId: "s1", state: "asleep", url: "", error: "", offBy: "7", offAt: OFF.at });
  await records.recordState("5", "s1", { state: "waking", url: "", error: "" });
  assert.deepEqual([row().offBy, row().offAt], [null, null]);
});

// The stand-in desktops (standInDesktops.js) start with no "waking" between.
test("a computer turned off that goes from asleep straight to awake loses its mark", async () => {
  const { records, row } = recordsWith({ serverId: "s1", state: "asleep", url: "", error: "", offBy: "7", offAt: OFF.at });
  await records.recordState("5", "s1", { state: "awake", url: "about:blank", error: "" });
  assert.deepEqual([row().offBy, row().offAt], [null, null]);
});

// Its server gone without putting it to sleep, its row still says awake: the start that brings it back is still a start.
test("a computer turned off whose row is left awake by a server that went loses its mark as it starts again", async () => {
  const { records, row } = recordsWith({ serverId: "s1", state: "awake", url: "", error: "", offBy: "7", offAt: OFF.at });
  await records.recordState("5", "s1", { state: "waking", url: "", error: "" });
  assert.deepEqual([row().offBy, row().offAt], [null, null]);
});

test("the last states of the computer being put away keep its mark", async () => {
  const { records, row } = recordsWith({ serverId: "s1", state: "awake", url: "", error: "", offBy: "7", offAt: OFF.at });
  await records.recordState("5", "s1", { state: "awake", url: "https://example.com", error: "" });
  await records.recordState("5", "s1", { state: "asleep", url: "", error: "" });
  assert.equal(row().offBy, "7");
});
