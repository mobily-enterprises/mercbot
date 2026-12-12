import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test, { after, before } from "node:test";
import { createServer } from "../../server.js";
import { createNotices } from "../../packages/notices/src/server/notices.js";
import { browser } from "../support/browser.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { within } from "../support/within.mjs";

// News of an invitation (D-36), in a copy that serves many people with invitations on: when one is made, withdrawn or
// decided, the account its address belongs to (found as JSKIT finds an invitation's recipient, by its email) gets an
// `invitations` notice on its bot events, from any server (D-15), so its open pages read their invitations again and the
// home switcher's dot comes and goes without the menu being opened. Nobody else hears of it: not another account, not
// the home's owner. The copy is started as homeInvitationsInApp.integration.test.js starts it, from a folder of the
// test's own holding Mercbot with that copy's config/extensions.js; this file runs on its own copy of TEST_DB_NAME.

const appRoot = path.resolve(import.meta.dirname, "../..");
const runtimeEnv = Object.freeze(testServerEnv({
  AUTH_LOCAL_SESSION_SECRET: "home-invitation-news-test-only-session-secret",
  // A new account confirms its address by its link, as JSKIT lets only a confirmed one answer an invitation.
  AUTH_LOCAL_EMAIL_CONFIRMATION: "true",
  DB_CLIENT: "pg",
  HOST: "127.0.0.1",
  NODE_ENV: "test",
  APP_ENV: "test",
  PORT: "0",
  SERVER_SURFACE: "all"
}));
const PASSWORD = "Home-invitation-news-test-password-2026!";

const cleanup = cleanupStack({ after });
let knex;
let app;
let notices;
let owner;
let other;
/** What each listened-to account's open pages heard, by user id. */
const heard = new Map();
/** Every notice on the bot events, whoever it was for: its key (the account it tells) and the notice. */
const everyone = [];
/** What the test waits for: each `ready()` is looked at again as each notice arrives, and its `resolve` called once it holds. */
const waiting = new Set();

/** Each wait whose condition a notice just met ends. */
function heardOne() {
  for (const wait of waiting) {
    if (!wait.ready()) continue;
    waiting.delete(wait);
    wait.resolve();
  }
}

/** Resolves once `ready()` holds, looked at as each notice arrives; fails as `what` never happening past a bound that only catches a hang. */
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

/** Mercbot as a copy with `extensions` as its config/extensions.js: a folder of the test's own to start a server in. */
async function copyWith(extensions) {
  const root = await tempFolder(cleanup, "mercbot-invitation-news-");
  for (const entry of await readdir(appRoot)) {
    if (entry !== "config") await symlink(path.join(appRoot, entry), path.join(root, entry));
  }
  await mkdir(path.join(root, "config"));
  for (const name of await readdir(path.join(appRoot, "config"))) {
    await copyFile(path.join(appRoot, "config", name), path.join(root, "config", name));
  }
  await writeFile(path.join(root, "config/extensions.js"), `export default ${JSON.stringify(extensions)};\n`);
  return root;
}

/** The server started in `root`, as `npm start` there starts it. */
async function serverIn(root, settings) {
  const started = process.cwd();
  process.chdir(root);
  try {
    return await createServer({ runtimeEnv, ...settings });
  } finally {
    process.chdir(started);
  }
}

/** A JSON:API body of `type` with `attributes`, as JSKIT's clients send one. */
const jsonApi = (type, attributes) => ({ json: { data: { type, attributes } }, headers: { "content-type": "application/vnd.api+json" } });

/**
 * A person who signs up with a password and confirms their address by its link, signed in, whose open pages the test
 * listens to: requests, email and id.
 */
async function signUp(name) {
  const request = browser(app);
  assert.equal((await request("GET", "/api/session")).status, 200);
  const email = `${name}-${randomUUID()}@example.test`;
  const registered = await request("POST", "/api/register", { json: { email, password: PASSWORD } });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  // The link the confirmation email carries: with no sender installed, a test copy answers it to the registration.
  const token = new URL(registered.body.confirmationUrl).searchParams.get("confirmation_token");
  const confirmed = await request("POST", "/api/register/confirm", { json: { token, password: PASSWORD } });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  const id = String((await knex("users").where({ email }).first("id")).id);
  heard.set(id, []);
  notices.subscribe("bots", id, (event) => {
    heard.get(id).push(event);
    heardOne();
  });
  return { request, email, id };
}

/** A home the owner makes, and an invitation from it to `email`: the home's slug, the invitation's id and its token. */
async function invitationTo(email) {
  const made = await owner.request("POST", "/api/workspaces", jsonApi("workspaces", { name: `Harbour ${randomUUID().slice(0, 8)}` }));
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const slug = made.body.data.attributes.slug;
  const sent = await owner.request("POST", `/api/w/${slug}/invites`, jsonApi("workspace-invite-creations", { email, roleSid: "member" }));
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const { createdInviteId, inviteTokenPreview } = sent.body.data.attributes;
  return { slug, id: createdInviteId, token: `inviteh_${createHash("sha256").update(inviteTokenPreview).digest("hex")}` };
}

/** The `invitations` notices `person`'s pages heard, once at least `count` came (waited for, as they come by NOTIFY). */
async function invitationNews(person, count) {
  const news = () => heard.get(person.id).filter((event) => event.type === "invitations");
  await whenHeard(() => news().length >= count, `${count} invitations notices`);
  return news();
}

/**
 * The `invitations` notices `person`'s pages heard. A notice the test sends them after the server's has come first:
 * PostgreSQL delivers notifications in the order they were sent, so anything the server sent them before is in.
 */
async function invitationNewsSoFar(person) {
  const mark = { type: "mark", n: randomUUID() };
  await notices.publish("bots", person.id, mark);
  await whenHeard(() => heard.get(person.id).some((event) => event.n === mark.n), "the mark coming");
  return heard.get(person.id).filter((event) => event.type === "invitations");
}

/**
 * The keys of every `invitations` notice sent since `start` (an index into `everyone`), to whichever account, once
 * every notice the server sent before has come (as invitationNewsSoFar waits for them).
 */
async function toldSince(start) {
  await invitationNewsSoFar(other);
  return everyone.slice(start).filter(({ event }) => event.type === "invitations").map(({ key }) => key);
}

before(async () => {
  knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  app = await serverIn(await copyWith({ workspaceInvitations: { enabled: true } }), { gate: false });
  cleanup.after(() => app.close());
  // The listener connects in the background: a probe notice, sent until it's heard, says it is listening.
  notices = createNotices({ knex });
  cleanup.after(() => notices.close());
  // A probe sent before it listens is lost, so it's sent again each time it goes unheard for a moment.
  let listening;
  const probe = new Promise((resolve) => (listening = resolve));
  notices.subscribe("bots", "probe", () => listening(true));
  let heardProbe = false;
  for (let tries = 0; tries < 25 && !heardProbe; tries += 1) {
    await notices.publish("bots", "probe", { type: "probe" });
    heardProbe = await within(probe, 200, false);
  }
  assert.ok(heardProbe, "the test's listener hears notices");
  notices.subscribeAll("bots", (event, key) => everyone.push({ key, event }));
  owner = await signUp("owner");
  other = await signUp("other");
});

test("an invitation made tells the invited account's open pages, and nobody else's", async () => {
  const invited = await signUp("invited");
  const start = everyone.length;
  await invitationTo(invited.email);
  assert.deepEqual(await invitationNews(invited, 1), [{ type: "invitations" }]);
  assert.deepEqual(await invitationNewsSoFar(other), []);
  assert.deepEqual(await invitationNewsSoFar(owner), []);
  assert.deepEqual(await toldSince(start), [invited.id], "no other key, such as the invitation's own id, is told");
});

test("an invitation withdrawn tells the invited account's open pages, and nobody else's", async () => {
  const invited = await signUp("invited");
  const start = everyone.length;
  const invitation = await invitationTo(invited.email);
  await invitationNews(invited, 1);
  const withdrawn = await owner.request("DELETE", `/api/w/${invitation.slug}/invites/${invitation.id}`);
  assert.equal(withdrawn.status, 200, JSON.stringify(withdrawn.body));
  assert.deepEqual(await invitationNews(invited, 2), [{ type: "invitations" }, { type: "invitations" }]);
  assert.deepEqual(await invitationNewsSoFar(other), []);
  assert.deepEqual(await invitationNewsSoFar(owner), []);
  assert.deepEqual(await toldSince(start), [invited.id, invited.id], "no other key, such as the invitation's own id, is told");
});

for (const decision of ["accept", "refuse"]) {
  test(`an invitation the invited account answers (${decision}) tells its other open pages, and nobody else's`, async () => {
    const invited = await signUp("invited");
    const start = everyone.length;
    const invitation = await invitationTo(invited.email);
    await invitationNews(invited, 1);
    const answered = await invited.request("POST", "/api/workspace/invitations/redeem", jsonApi("workspace-invitation-decisions", { token: invitation.token, decision }));
    assert.equal(answered.status, 200, JSON.stringify(answered.body));
    assert.deepEqual(await invitationNews(invited, 2), [{ type: "invitations" }, { type: "invitations" }]);
    assert.deepEqual(await invitationNewsSoFar(other), []);
    assert.deepEqual(await invitationNewsSoFar(owner), []);
    assert.deepEqual(await toldSince(start), [invited.id, invited.id], "no other key, such as the invitation's own id, is told");
  });
}

test("an invitation to an address with no account tells nobody", async () => {
  const start = everyone.length;
  await invitationTo(`nobody-${randomUUID()}@example.test`);
  assert.deepEqual(await invitationNewsSoFar(other), []);
  assert.deepEqual(await invitationNewsSoFar(owner), []);
  assert.deepEqual(await toldSince(start), []);
});
