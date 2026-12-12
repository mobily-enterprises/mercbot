import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { createServer } from "../../server.js";
import { createNotices } from "../../packages/notices/src/server/notices.js";
import { browser } from "../support/browser.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { within } from "../support/within.mjs";

// When a home's people change (HomeChangesFeature.js), everyone with a membership there hears `home-changed` on their
// bot events, from any server (D-15), so their open pages read their homes again: whatever their membership's status,
// so someone just removed hears it too, and their page leaves the home. Through the app's real routes for removing a
// member and changing one's role (JSKIT's workspace.member.remove and workspace.member.role.update), on this file's own
// copy of TEST_DB_NAME.

const runtimeEnv = Object.freeze(testServerEnv({
  AUTH_LOCAL_SESSION_SECRET: "home-member-news-test-only-session-secret",
  // Registering signs in at once here; the app itself confirms new accounts' email (JSKIT local auth).
  AUTH_LOCAL_EMAIL_CONFIRMATION: "false",
  DB_CLIENT: "pg",
  HOST: "127.0.0.1",
  NODE_ENV: "test",
  APP_ENV: "test",
  PORT: "0",
  SERVER_SURFACE: "all"
}));
const PASSWORD = "Home-member-news-test-password-2026!";
const JSON_API = { "content-type": "application/vnd.api+json" };

const cleanup = cleanupStack({ after });
let knex;
let app;
let notices;
/** Ann makes each test's home; Ben and Cy join it (registering is limited, so they're made once). */
let ann;
let ben;
let cy;
/** What each listened-to account's open pages heard, by user id. */
const heard = new Map();
/** Waits looked at again as each notice arrives: each `ready()`, and its `resolve` once it holds. */
const waiting = new Set();

/** Resolves once `ready()` holds, looked at as each notice arrives; fails naming `what` past a bound that only catches a hang. */
async function whenHeard(ready, what) {
  if (ready()) return;
  const wait = { ready };
  const arrived = new Promise((resolve) => (wait.resolve = resolve));
  waiting.add(wait);
  const late = Symbol("late");
  if ((await within(arrived, 5000, late)) === late) {
    waiting.delete(wait);
    throw new Error(`never: ${what}`);
  }
}

/** Someone registered and signed in, whose open pages the test listens to: requests and id. */
async function person(label) {
  const request = browser(app);
  const email = `${label}-${randomUUID()}@example.test`;
  assert.equal((await request("GET", "/api/session")).status, 200);
  const registered = await request("POST", "/api/register", { json: { email, password: PASSWORD } });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  const id = String((await knex("users").where({ email }).first("id")).id);
  heard.set(id, []);
  notices.subscribe("bots", id, (event) => {
    heard.get(id).push(event);
    for (const wait of waiting) {
      if (!wait.ready()) continue;
      waiting.delete(wait);
      wait.resolve();
    }
  });
  return { request, id };
}

/**
 * The `home-changed` notices of the home `homeId` that `who`'s pages heard since they were last asked (their own first
 * home's, made as they registered, are another home's), once at least `count` came (waited for, as they come by NOTIFY
 * after the server's answer). A notice the test sends them then comes last: PostgreSQL delivers notifications in the
 * order they were sent, so anything the server sent them before is in.
 */
async function homeNewsOf(who, homeId, count) {
  const news = () => heard.get(who.id).filter((event) => event.type === "home-changed" && event.homeId === homeId);
  await whenHeard(() => news().length >= count, `${count} home-changed notices`);
  const mark = { type: "mark", n: randomUUID() };
  await notices.publish("bots", who.id, mark);
  await whenHeard(() => heard.get(who.id).some((event) => event.n === mark.n), "the mark coming");
  const told = news();
  heard.set(who.id, []);
  return told;
}

/**
 * A home Ann makes, as New home does, with Ben and Cy as its members: its slug and id. Making it tells Ann, its one
 * member then; Ben and Cy join once she has heard it, so what they hear next is the test's own change.
 */
async function homeOfThree() {
  const created = await ann.request("POST", "/api/workspaces", {
    json: { data: { type: "workspaces", attributes: { name: `Harbour ${randomUUID().slice(0, 8)}` } } },
    headers: JSON_API
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const homeId = String(created.body.data.id);
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());
  await homeNewsOf(ann, homeId, 1);
  await knex("workspace_memberships").insert([ben, cy].map((who) => ({ workspace_id: homeId, user_id: who.id, role_sid: "member", status: "active" })));
  return { slug: created.body.data.attributes.slug, homeId };
}

before(async () => {
  knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  app = await createServer({ runtimeEnv });
  cleanup.after(() => app.close());
  notices = createNotices({ knex });
  cleanup.after(() => notices.close());
  // The listener connects in the background: a probe notice, sent until it's heard, says it is listening.
  let listening;
  const probe = new Promise((resolve) => (listening = resolve));
  notices.subscribe("bots", "probe", () => listening(true));
  let heardProbe = false;
  for (let tries = 0; tries < 25 && !heardProbe; tries += 1) {
    await notices.publish("bots", "probe", { type: "probe" });
    heardProbe = await within(probe, 200, false);
  }
  assert.ok(heardProbe, "the test's listener hears notices");
  [ann, ben, cy] = [await person("ann"), await person("ben"), await person("cy")];
});

test("someone removed from a home hears that it changed, so their open page leaves it", async () => {
  const { slug, homeId } = await homeOfThree();
  const removed = await ann.request("DELETE", `/api/w/${encodeURIComponent(slug)}/members/${ben.id}`);
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.deepEqual(await homeNewsOf(ben, homeId, 1), [{ type: "home-changed", homeId }]);
});

test("everyone still in a home hears that someone was removed from it", async () => {
  const { slug, homeId } = await homeOfThree();
  const removed = await ann.request("DELETE", `/api/w/${encodeURIComponent(slug)}/members/${ben.id}`);
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.deepEqual([await homeNewsOf(ann, homeId, 1), await homeNewsOf(cy, homeId, 1)], [[{ type: "home-changed", homeId }], [{ type: "home-changed", homeId }]]);
});

test("someone whose role in a home changes hears that it changed, and so does everyone else in it", async () => {
  const { slug, homeId } = await homeOfThree();
  const changed = await ann.request("PATCH", `/api/w/${encodeURIComponent(slug)}/members/${ben.id}/role`, {
    json: { data: { type: "workspace-member-role-updates", attributes: { roleSid: "admin" } } },
    headers: JSON_API
  });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  const told = [{ type: "home-changed", homeId }];
  assert.deepEqual([await homeNewsOf(ben, homeId, 1), await homeNewsOf(ann, homeId, 1), await homeNewsOf(cy, homeId, 1)], [told, told, told]);
});
