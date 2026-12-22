import assert from "node:assert/strict";
import test from "node:test";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";

// What a bot reads when an apps tool fails (quality pass, 2026-12-06): the data gate's or an app's refusal in its own
// words, which the bot passes on; the server's own failure (a fault in the code, the database's error, the database not
// reached) logged, and to the bot only that it went wrong, never the database's words naming its tables and queries.

const SORRY = { error: "Something went wrong on Mercbot's side, so this didn't finish. Say so plainly, and read the records again before you try a change again." };

/** A bot's apps tools in its chat, over `watches` and `catalog` that answer as the test says. */
function toolsWith({ watches = {}, catalog = {} }) {
  const apps = {
    gate: {},
    registry: {},
    watches,
    catalog: { match: () => "contacts", entries: () => [], ...catalog },
    views: {},
    layers: {}
  };
  return buildAppTools({
    apps, directory: { findBot: async () => ({ name: "Tess" }) }, call: {}, botId: "7", chatBotId: "9", userId: "3",
    isBuilder: false, after: [], attempted: [], via: null, postLead: async () => {}, attempt: async () => ({})
  });
}

test("the data gate's refusal reaches the bot in its own words, and nothing is logged", async (context) => {
  const logged = context.mock.method(console, "error", () => {});
  const refusal = Object.assign(new Error("There's no such watch."), { statusCode: 404, code: "apps_watch_missing" });
  const tools = toolsWith({ watches: { remove: async () => { throw refusal; } } });
  assert.deepEqual(await tools.watchRemove.execute({ name: "Nope" }), { error: "There's no such watch." });
  assert.equal(logged.mock.callCount(), 0);
});

test("the database's own error never reaches the bot: it's logged, and the bot reads that it went wrong", async (context) => {
  const logged = context.mock.method(console, "error", () => {});
  const database = Object.assign(new Error('relation "app_watches" does not exist'), { severity: "ERROR", routine: "parserOpenTable", code: "42P01" });
  const unreached = Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:5432"), { code: "ECONNREFUSED", syscall: "connect" });
  const tools = toolsWith({
    watches: { create: async () => { throw database; } },
    catalog: { ensureTable: async () => { throw unreached; } }
  });
  assert.deepEqual(await tools.watchCreate.execute({ name: "Big", table: "deals", on: "any", instructions: "Tell me." }), SORRY);
  assert.deepEqual(await tools.tableEnsure.execute({ table: "contacts" }), SORRY);
  assert.deepEqual(logged.mock.calls.map((call) => call.arguments), [
    ["A bot's apps tool failed:", database],
    ["A bot's apps tool failed:", unreached]
  ]);
});

test("a fault in the code is the server's failure too, not words for the bot", async (context) => {
  context.mock.method(console, "error", () => {});
  const tools = toolsWith({ watches: { setEnabled: async () => { throw new TypeError("Cannot read properties of undefined (reading 'id')"); } } });
  assert.deepEqual(await tools.watchPause.execute({ name: "Big" }), SORRY);
});

test("the database's error wrapped by the data layer is the server's failure too, never its SQL", async (context) => {
  const logged = context.mock.method(console, "error", () => {});
  const database = Object.assign(new Error('duplicate key value violates unique constraint "ux_app_tables_key"'), { severity: "ERROR", routine: "_bt_check_unique", code: "23505" });
  const wrapped = Object.assign(new Error('insert into "app_tables" ("id") values ($1) - duplicate key value violates unique constraint "ux_app_tables_key"', { cause: database }), { name: "RestApiWriteError", code: "23505" });
  const tools = toolsWith({ catalog: { ensureTable: async () => { throw wrapped; } } });
  assert.deepEqual(await tools.tableEnsure.execute({ table: "contacts" }), SORRY);
  assert.deepEqual(logged.mock.calls.map((call) => call.arguments), [["A bot's apps tool failed:", wrapped]]);
});
