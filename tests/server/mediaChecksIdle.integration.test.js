import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createMediaGuard } from "../../packages/account/src/server/mediaCheck.js";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { createMediaChecks } from "../../packages/files/src/server/mediaChecks.js";
import { PICTURE } from "../support/browser.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { within } from "../support/within.mjs";

// A copy that checks pictures and videos afterwards (D-90) sweeps media_checks on every server (D-15). Idle, a sweep
// reads when the first waiting row may be taken and sleeps until then, at most a minute; a server that queues rows tells
// every server, whose sweep looks again at once (D-222). Two servers share one notice bus here; the sweeps' timers pass
// on a clock the test moves (moduleClock), never waited out.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/** Notices between the test's servers, as PostgreSQL's reach every server: each publish reaches every subscriber. */
function noticeBus() {
  const listeners = new Set();
  return {
    publish: async (topic, key, event) => {
      for (const listener of listeners) if (listener.topic === topic && listener.key === String(key)) listener.heard(event);
    },
    publishMany: async () => {},
    subscribe: (topic, key, heard) => {
      const listener = { topic, key: String(key), heard };
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}

test("a server's media check sweep, left idle and woken by another server's queued picture", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const [userId] = (await knex("users").orderBy("id").limit(1).pluck("id")).map(String);
  const [made] = await knex("workspaces")
    .insert({ slug: `media-idle-${randomBytes(5).toString("hex")}`, name: "Media idle", owner_user_id: userId, is_personal: false })
    .returning("id");
  const home = String(made.id);
  const volume = await tempFolder(cleanup, "mercbot-media-idle-");
  await fs.writeFile(path.join(volume, ".mercbot-files"), "");
  cleanup.after(async () => {
    await knex("media_checks").where({ workspace_id: home }).del();
    await knex("workspaces").where({ id: home }).del();
  });
  const { resources, systemContext } = (await ownedHandles(knex, cleanup, { "mercbot.files": FILES_OWNS })).features["mercbot.files"];
  const store = createFileStore({ root: volume, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const place = store.placeFor({ homeId: home, chatId: "5", chatKind: "private", botId: "41" });
  await store.prepare(place);
  const real = await store.resolve(place, "/files/chat/cat.png");
  await fs.mkdir(path.dirname(real), { recursive: true });
  await fs.writeFile(real, PICTURE);
  const asked = [];
  // The copy asked to check a picture: what the sweep does before then (reading the file) sends no statement to settle on.
  let checked;
  const checking = new Promise((resolve) => {
    checked = resolve;
  });
  const copy = { check: async (item) => (asked.push(item.path), checked(), { verdict: "allow" }), checkText: async () => ({ verdict: "allow" }) };
  const notices = noticeBus();
  const records = { messages: { appendLines: async (lines) => lines }, chats: { peopleOf: async () => new Map() } };
  const server = () => createMediaChecks({ guard: createMediaGuard(copy), mediaChecks: resources.mediaChecks, systemContext, store, records, notices });

  const clock = moduleClock(context, ["packages/notices/src/server/wakeLoop.js", "packages/files/src/server/mediaChecks.js"], { dates: true });
  const sent = [];
  const counted = (query) => sent.push(String(query?.sql || ""));
  knex.on("query", counted);
  cleanup.after(() => knex.removeListener("query", counted));
  /** Until the sweep's work in hand is done: nothing sent, and no statement running, three looks in a row. */
  const settle = async () => {
    for (let quiet = 0, seen = -1; quiet < 3;) {
      const { rows: [{ busy }] } = await knex.raw(
        "select count(*)::int as busy from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and state in ('active', 'idle in transaction')"
      );
      await new Promise((resolve) => setImmediate(resolve));
      // The look above is the test's own statement: only the sweep's count.
      quiet = busy === 0 && sent.length - 1 === seen ? quiet + 1 : 0;
      seen = sent.length;
    }
  };
  const pass = async (ms) => {
    for (let moved = 0; moved < ms; moved += 1000) {
      await clock.advance(1000);
      await settle();
    }
  };
  const sweeps = server();
  sweeps.startSweeping();
  cleanup.after(() => sweeps.stop());
  await settle();

  await context.test("sends its database one statement over an idle minute: when the first waiting check falls due", async () => {
    const from = sent.length;
    await pass(60_000);
    const sweepStatements = sent.slice(from).filter((sql) => !sql.includes("pg_stat_activity"));
    assert.deepEqual(sweepStatements.map((sql) => sql.replace(/\s+/gu, " ").trim()), ['select min("media_checks"."check_after") as "m0" from "media_checks"']);
  });

  await context.test("checks a picture another server queued as soon as that server tells it, the clock unmoved", async () => {
    const other = server();
    await other.filesLater({ place, paths: ["/files/chat/cat.png"], workspaceId: home, userId });
    await within(checking, 10_000);
    await settle();
    assert.deepEqual(asked, ["/files/chat/cat.png"]);
    assert.equal((await knex("media_checks").where({ workspace_id: home })).length, 0, "checked and gone from the queue");
  });
});
