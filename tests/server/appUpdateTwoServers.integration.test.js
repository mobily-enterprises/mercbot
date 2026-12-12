import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { bootServer, signUp } from "./characterization/http.mjs";
import { forget, insertRows, seedHome } from "./characterization/seed.mjs";

// An app open on a page while its new version is published from a page on another server (D-202, amended 2026-12-07;
// D-15). Two Mercbot servers share this file's own copy of TEST_DB_NAME, each with its own JSKIT runtime, as two web
// instances are: Pat's page holds the home's bot events open on server B, and Pat publishes the app's draft through
// server A. B's stream tells the page which app has a new live version, and which, so an app kept open in the bar takes
// it (useAppFrames.js). The app and its draft are seeded rows, as the Builder leaves a draft (a text screen, no tables).

const SCREENS = { home: "main", screens: { main: { content: [{ type: "text", value: "Hello" }] } } };

let knex;
let a;
let b;
let pat;
let home;

before(async () => {
  knex = await connectTestDatabase();
  a = await bootServer();
  b = await bootServer();
  pat = await signUp(a, knex, "pat");
  home = await seedHome(knex, pat.id);
});

after(async () => {
  await Promise.all([a?.close(), b?.close()]);
  await forget(knex, [home], [pat]);
  await knex?.destroy();
});

/**
 * The home's bot events opened on `server` with a ticket server A issued to Pat (no cookie, as the page's EventSource):
 * `heard(type, wanted)` answers the data of the first event of that type the stream brought, or brings, that `wanted`
 * holds for; `close()` ends it.
 * @param {import("fastify").FastifyInstance} server
 */
async function botEventsOn(server) {
  const ticket = await pat.post("/api/session/ticket", { purpose: "events" });
  assert.equal(ticket.status, 200, JSON.stringify(ticket.body));
  const stop = new AbortController();
  const response = await server.inject({
    method: "GET",
    url: `${home.url}/bot-events?jskit_ticket=${encodeURIComponent(ticket.body.ticket)}`,
    headers: { accept: "text/event-stream" },
    payloadAsStream: true,
    signal: stop.signal
  });
  assert.equal(response.statusCode, 200);
  const stream = response.stream();
  let text = "";
  const received = [];
  const waiting = new Set();
  const settle = () => {
    for (const wait of [...waiting]) {
      const found = received.find((event) => event.type === wait.type && wait.wanted(event.data));
      if (!found) continue;
      waiting.delete(wait);
      wait.resolve(found.data);
    }
  };
  stream.on("data", (chunk) => {
    text += String(chunk);
    let end = text.indexOf("\n\n");
    while (end >= 0) {
      const block = text.slice(0, end);
      text = text.slice(end + 2);
      const type = /^event: (.*)$/mu.exec(block)?.[1];
      const data = /^data: (.*)$/mu.exec(block)?.[1];
      if (type && data) received.push({ type, data: JSON.parse(data) });
      end = text.indexOf("\n\n");
    }
    settle();
  });
  await new Promise((resolve) => stream.once("data", resolve));
  return {
    heard: (type, wanted) => new Promise((resolve) => {
      waiting.add({ type, wanted, resolve });
      settle();
    }),
    close: () => stop.abort()
  };
}

/** How often bothListening reads PostgreSQL's sessions again: another server's LISTEN tells this process nothing. */
const LISTEN_POLL_MS = 25;

/**
 * Until both servers' notices connections listen (their `LISTEN mercbot_notices` done, notices.js), as PostgreSQL shows
 * them: a notice sent before B listens is never heard. Nothing tells this process when another connection's LISTEN is
 * done, so it reads the sessions again every LISTEN_POLL_MS; it fails in words after 3 seconds, which only a hang takes,
 * well inside the test's own time limit with the stream opened before it (a failing run took 9.2 s at 5 seconds).
 */
async function bothListening() {
  const end = Date.now() + 3_000;
  for (;;) {
    const { rows: [{ listening }] } = await knex.raw(
      "select count(*)::int as listening from pg_stat_activity where datname = current_database() and state = 'idle' and query = 'LISTEN mercbot_notices'"
    );
    if (listening === 2) return;
    if (Date.now() > end) assert.fail(`Never: both servers listening for the home's notices (${listening} of 2 listen).`);
    await new Promise((resolve) => setTimeout(resolve, LISTEN_POLL_MS));
  }
}

test("a new version published through server A reaches the home's bot events on server B as the app and its live version", async () => {
  const [app] = await insertRows(knex, "apps", { id: "a-update-two", slug: "notes", name: "Notes" }, home.id);
  const [draft] = await insertRows(knex, "app_versions", { app_id: app.id, definition: SCREENS, summary: "First" }, home.id);
  await knex("apps").where({ id: app.id }).update({ draft_version_id: draft.id });
  const events = await botEventsOn(b);
  try {
    await bothListening();
    const heard = events.heard("apps", (data) => data.slug === "notes");
    const published = await pat.post(`${home.url}/apps/notes/publish`);
    assert.equal(published.status, 200, JSON.stringify(published.body));
    assert.deepEqual(await heard, { slug: "notes", liveVersionId: String(draft.id) });
  } finally {
    events.close();
  }
});
