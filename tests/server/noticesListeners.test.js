import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { createNotices } from "../../packages/notices/src/server/notices.js";

// Who hears a notice on this server (D-15, D-222): a page listens for its own key's notices of a topic (subscribe), a
// background loop for every key's (subscribeAll), and each hears them until it stops. The listening connection is a
// stand-in that hands over notices as PostgreSQL would; no database.

/** Notices on a stand-in listening connection: `notify` delivers a notice to it as PostgreSQL would. */
function standInNotices(context) {
  const client = Object.assign(new EventEmitter(), {
    connect: async () => {},
    query: async () => {},
    end: async () => {}
  });
  const knex = { client: { config: { connection: "postgres://stand-in/notices" } }, raw: async () => ({}) };
  const notices = createNotices({ knex, newClient: () => client });
  context.after(() => notices.close());
  const notify = (topic, key, event) => client.emit("notification", { payload: JSON.stringify({ topic, key, event }) });
  return { notices, notify };
}

test("a page hears its own key's notices and a loop every key's of the topic, each until it stops listening", (context) => {
  const { notices, notify } = standInNotices(context);
  const heard = [];
  const stopPat = notices.subscribe("bots", "pat", (event, key) => heard.push(["pat", event.n, key]));
  const stopSeven = notices.subscribe("bots", 7, (event, key) => heard.push(["7", event.n, key]));
  const stopAll = notices.subscribeAll("bots", (event, key) => heard.push(["all", event.n, key]));

  notify("bots", "pat", { n: 1 });
  notify("bots", "sam", { n: 2 });
  notify("bots", "7", { n: 3 });
  notify("apps", "pat", { n: 4 });
  assert.deepEqual(heard, [
    ["pat", 1, "pat"],
    ["all", 1, "pat"],
    ["all", 2, "sam"],
    ["7", 3, "7"],
    ["all", 3, "7"]
  ], "a key's listeners first, then the topic's; another topic reaches neither");

  heard.length = 0;
  stopPat();
  stopPat();
  notify("bots", "pat", { n: 5 });
  assert.deepEqual(heard, [["all", 5, "pat"]], "a page that stopped hears nothing more, and stopping twice changes nothing");

  heard.length = 0;
  stopAll();
  notify("bots", "pat", { n: 6 });
  notify("bots", "7", { n: 7 });
  assert.deepEqual(heard, [["7", 7, "7"]], "a loop that stopped hears nothing more; the other page still hears its own");

  heard.length = 0;
  stopSeven();
  notices.subscribe("bots", "pat", (event) => heard.push(["pat again", event.n]));
  notices.subscribeAll("bots", (event) => heard.push(["all again", event.n]));
  notify("bots", "pat", { n: 8 });
  notify("bots", "7", { n: 9 });
  assert.deepEqual(heard, [["pat again", 8], ["all again", 8], ["all again", 9]], "listening again after the last one stopped");
});
