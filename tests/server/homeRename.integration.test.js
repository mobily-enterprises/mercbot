import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createServer } from "../../server.js";
import { createNotices } from "../../packages/notices/src/server/notices.js";
import { browser } from "../support/browser.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { within } from "../support/within.mjs";

// Renaming a home (D-103), through the app's real routes on the disposable test database: JSKIT's own route for a
// workspace's profile (PATCH /api/w/<home>, workspace.workspaces.update) renames it for its owners and admins, and every
// person's list of homes, which the sidebar and the home switcher show, has the new name at once; a member is refused
// 403 and someone outside the home 404, as for a home that isn't there, and an empty name (spaces only included) and
// one longer than 160 characters are refused, each leaving the name as it was; everyone in the home hears of it
// (home-changed), so open pages read their homes again. Signing up or in makes no home: a person's first home is the one
// they make, at the address they choose, and one asked for again gets JSKIT's next free address (D-295).
for (const name of ["DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "TEST_DB_NAME"]) {
  assert.ok(process.env[name]?.trim(), `${name} must explicitly identify a disposable test database.`);
}

const runtimeEnv = {
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "home-rename-test-only-secret",
  // Registering signs in at once here; the app itself confirms new accounts' email (JSKIT local auth).
  AUTH_LOCAL_EMAIL_CONFIRMATION: "false",
  DB_CLIENT: "pg",
  HOST: "127.0.0.1",
  NODE_ENV: "test",
  APP_ENV: "test",
  PORT: "0",
  SERVER_SURFACE: "all"
};
const JSON_API = "application/vnd.api+json";
const PASSWORD = "Home-rename-test-password-2026!";

/** Someone registered and signed in: their session and email. */
async function person(app, label) {
  const request = browser(app);
  const email = `${label}-${randomUUID()}@example.test`;
  assert.equal((await request("GET", "/api/session")).status, 200);
  const registered = await request("POST", "/api/register", { json: { email, password: PASSWORD } });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  const session = await request("GET", "/api/session");
  assert.equal(session.body.authenticated, true);
  return { request, email };
}

/** Each home in someone's list, by slug: its name, as the sidebar and the home switcher show it. */
async function namesSeenBy(who) {
  const listed = await who.request("GET", "/api/workspaces");
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  return new Map((listed.body.data || []).map((entry) => [entry.attributes.slug, entry.attributes.name]));
}

const rename = (who, slug, name) => who.request("PATCH", `/api/w/${encodeURIComponent(slug)}`, {
  json: { data: { type: "workspaces", attributes: { name } } },
  headers: { "content-type": JSON_API }
});

test("a home's owners and admins rename it for everyone in it; a member, an outsider and a bad name are refused", async (context) => {
  const app = await createServer({ runtimeEnv });
  context.after(() => app.close());
  const knex = await connectTestDatabase();
  const made = [];
  context.after(async () => {
    await knex("workspace_memberships").whereIn("workspace_id", made).del();
    await knex("workspace_settings").whereIn("workspace_id", made).del();
    await knex("workspaces").whereIn("id", made).del();
    await knex.destroy();
  });
  const idOf = async (who) => String((await knex("users").where({ email: who.email }).first()).id);

  const ann = await person(app, "ann");
  const ada = await person(app, "ada");
  const ben = await person(app, "ben");
  const sam = await person(app, "sam");

  // Ann makes a home, as New home does, and Ada joins it as an admin and Ben as a member.
  const newHome = { data: { type: "workspaces", attributes: { name: "Shop team" } } };
  const created = await ann.request("POST", "/api/workspaces", { json: newHome, headers: { "content-type": JSON_API } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const slug = created.body.data.attributes.slug;
  const homeId = String(created.body.data.id);
  made.push(homeId);
  await knex("workspace_memberships").insert([
    { workspace_id: homeId, user_id: await idOf(ada), role_sid: "admin", status: "active" },
    { workspace_id: homeId, user_id: await idOf(ben), role_sid: "member", status: "active" }
  ]);
  assert.equal((await namesSeenBy(ben)).get(slug), "Shop team");

  // Everyone in the home hears of a rename on their bot events (from any server), so their open pages read their homes
  // again. The listener connects in the background: a probe notice, sent until it's heard, says it is listening.
  const notices = createNotices({ knex });
  context.after(() => notices.close());
  // A probe sent before it listens is lost, so it's sent again each time it goes unheard for a moment.
  let listening;
  const probe = new Promise((resolve) => (listening = resolve));
  notices.subscribe("bots", `probe-${homeId}`, () => listening(true));
  let heardProbe = false;
  for (let tries = 0; tries < 25 && !heardProbe; tries += 1) {
    await notices.publish("bots", `probe-${homeId}`, { type: "probe" });
    heardProbe = await within(probe, 200, false);
  }
  assert.ok(heardProbe, "the test's listener hears notices");
  const heard = [];
  let toldOfRename;
  const renameHeard = new Promise((resolve) => (toldOfRename = resolve));
  notices.subscribe("bots", await idOf(ben), (event) => {
    heard.push(event);
    if (event.type === "home-changed") toldOfRename();
  });

  // The owner renames it: everyone's list has the new name at once, the server keeping it trimmed.
  const renamed = await rename(ann, slug, "  The Smiths  ");
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.equal(renamed.body.data.attributes.name, "The Smiths");
  for (const who of [ann, ada, ben]) assert.equal((await namesSeenBy(who)).get(slug), "The Smiths");
  // Bounded only to catch a hang: the notice comes by NOTIFY.
  await within(renameHeard, 5000, null);
  assert.deepEqual(heard.filter((event) => event.type === "home-changed"), [{ type: "home-changed", homeId }], "Ben's page hears of it");

  // An admin may rename it too, to a name of 160 characters, the most a name may have.
  const longest = "L".repeat(160);
  assert.equal((await rename(ada, slug, longest)).status, 200);
  assert.equal((await namesSeenBy(ben)).get(slug), longest);
  assert.equal((await rename(ada, slug, "The Smiths")).status, 200);

  // A member is refused 403, and someone outside the home 404 (workspaces.workspace.notFound), as JSKIT answers a
  // workspace the person isn't in: as one that isn't there. The name stays.
  const byMember = await rename(ben, slug, "Ben's now");
  assert.equal(byMember.status, 403, JSON.stringify(byMember.body));
  const byOutsider = await rename(sam, slug, "Sam's now");
  assert.equal(byOutsider.status, 404, JSON.stringify(byOutsider.body));
  assert.equal(byOutsider.body?.errors?.[0]?.code, "workspaces.workspace.notFound", JSON.stringify(byOutsider.body));
  assert.equal((await namesSeenBy(sam)).has(slug), false);

  // An empty name, spaces only, and one longer than 160 characters are refused with JSKIT's code and words; the name stays.
  const refusals = [];
  for (const name of ["", "   ", "L".repeat(161)]) {
    const refused = await rename(ann, slug, name);
    refusals.push((refused.body?.errors || []).map((error) => [refused.status, error.code, error.detail, error.source?.pointer]));
  }
  const tooShort = [400, "validation_failed", "Use at least 1 character.", "/data/attributes/name"];
  assert.deepEqual(refusals, [[tooShort], [tooShort], [[400, "validation_failed", "Use no more than 160 characters.", "/data/attributes/name"]]]);
  assert.equal((await knex("workspaces").where({ id: homeId }).first()).name, "The Smiths", "the name is as the owner last kept it");
});

test("signing up and in makes no home: a person's first home is the one they make, at the address they choose", async (context) => {
  const app = await createServer({ runtimeEnv });
  const knex = await connectTestDatabase();
  const made = [];
  context.after(async () => {
    await knex("workspaces").whereIn("id", made).del();
    await knex.destroy();
    await app.close();
  });
  const kim = await person(app, "kim");
  assert.deepEqual([...(await namesSeenBy(kim))], [], "no home is made for her as she signs up");
  const address = `kims-${randomUUID().slice(0, 8)}`;
  const makeHome = (name) => kim.request("POST", "/api/workspaces", {
    json: { data: { type: "workspaces", attributes: { name, slug: address } } },
    headers: { "content-type": JSON_API }
  });
  const first = await makeHome("Kim and family");
  assert.equal(first.status, 200, JSON.stringify(first.body));
  made.push(String(first.body.data.id));
  // The address asked for again: JSKIT gives the next free one, which the answer says (the screens say so, D-295).
  const second = await makeHome("Kim's team");
  assert.equal(second.status, 200, JSON.stringify(second.body));
  made.push(String(second.body.data.id));
  assert.deepEqual([first.body.data.attributes.slug, second.body.data.attributes.slug], [address, `${address}-2`]);

  assert.equal((await kim.request("POST", "/api/logout", { json: {} })).status, 200);
  const signedIn = await kim.request("POST", "/api/login", { json: { email: kim.email, password: PASSWORD } });
  assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body));
  assert.deepEqual(Object.fromEntries(await namesSeenBy(kim)), { [address]: "Kim and family", [`${address}-2`]: "Kim's team" }, "signing in again makes none");
});
