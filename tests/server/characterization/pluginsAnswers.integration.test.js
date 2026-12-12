import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { connectTestDatabase } from "../../support/testDatabase.mjs";
import { bootServer, signUp } from "./http.mjs";
import { forget, seedHome } from "./seed.mjs";

// Connect apps' list (D-31, D-33, D-111) over HTTP, and the smaller answers beside it (Speed pass, SP-2): the whole list
// carries the release's catalogue of hundreds of apps with the home's state of each; the composer's @ and the search
// palette offer only the home's installed apps, so they ask for those alone (installed=1); and the catalogue itself is
// the same for everyone until the next release, so it's served on its own, kept by the browser, beside the home's state
// alone (state=1), which together say what the whole list says.

let app;
let knex;
let pat;
let home;

before(async () => {
  knex = await connectTestDatabase();
  app = await bootServer();
  pat = await signUp(app, knex, "pat");
  home = await seedHome(knex, pat.id);
  await knex("home_plugins").insert(["gmail", "github"].map((pluginId) => ({ workspace_id: home.id, plugin_id: pluginId, user_id: pat.id })));
  await knex("plugin_accounts").insert({ user_id: pat.id, workspace_id: home.id, plugin_id: "github", name: "Pat's", label: "pat@example.com", status: "connected" });
  await knex("plugin_actions_off").insert({ workspace_id: home.id, plugin_id: "gmail", action_id: "send_email" });
});

after(async () => {
  await app?.close();
  await forget(knex, [home], [pat]);
  await knex?.destroy();
});

const bytes = (body) => Buffer.byteLength(JSON.stringify(body));

/** The catalogue with the home's state: every app not in the state is as the catalogue has it, not installed, no accounts, every action on, not wanted. */
function merged(catalogue, homeApps) {
  const byId = new Map(homeApps.map((plugin) => [plugin.id, plugin]));
  return catalogue.map((entry) => ({
    ...entry,
    installed: false,
    canRemove: false,
    accounts: [],
    ...(entry.actions?.length ? { actions: entry.actions.map((action) => ({ ...action, enabled: true })) } : {}),
    ...(entry.soon ? { wanted: false } : {}),
    ...byId.get(entry.id)
  }));
}

test("the composer's and palette's apps are the home's installed ones alone, each as the whole list has it", async (context) => {
  const whole = await pat.get(`${home.url}/plugins`);
  const installed = await pat.get(`${home.url}/plugins?installed=1`);
  assert.equal(installed.status, 200, JSON.stringify(installed.body));
  assert.deepEqual(installed.body.plugins.map((plugin) => plugin.id).sort(), ["github", "gmail"]);
  for (const plugin of installed.body.plugins) assert.deepEqual(plugin, whole.body.plugins.find((entry) => entry.id === plugin.id), plugin.id);
  assert.equal(installed.body.skills, undefined, "no skills: neither shows them");
  assert.deepEqual([installed.body.pasteSignIn, installed.body.managesHome], [whole.body.pasteSignIn, whole.body.managesHome]);
  const catalogue = JSON.parse((await app.inject({ method: "GET", url: "/api/plugins/catalogue" })).body).plugins;
  assert.deepEqual(whole.body.plugins.map((plugin) => plugin.id), catalogue.map((entry) => entry.id), "the whole list is every app of the catalogue, in its order");
  context.diagnostic(`GET /plugins ${bytes(whole.body)} bytes, ?installed=1 ${bytes(installed.body)} bytes`);
});

test("the catalogue, served alone and kept until the next release, with the home's state says what the whole list says", async (context) => {
  const whole = await pat.get(`${home.url}/plugins`);
  const state = await pat.get(`${home.url}/plugins?state=1`);
  assert.equal(state.status, 200, JSON.stringify(state.body));
  assert.deepEqual(state.body.plugins.map((plugin) => plugin.id).sort(), ["github", "gmail"], "only the apps with something of the home's");
  assert.deepEqual(state.body.skills, whole.body.skills);

  const first = await app.inject({ method: "GET", url: "/api/plugins/catalogue" });
  assert.equal(first.statusCode, 200);
  assert.equal(first.headers.etag, `"${state.body.catalogue}"`, "the state names the catalogue it goes with");
  assert.equal(first.headers["cache-control"], "no-cache");
  const again = await app.inject({ method: "GET", url: "/api/plugins/catalogue", headers: { "if-none-match": first.headers.etag } });
  assert.deepEqual([again.statusCode, again.body], [304, ""], "a browser's copy of this release's is still good");
  const versioned = await app.inject({ method: "GET", url: `/api/plugins/catalogue?v=${state.body.catalogue}` });
  assert.equal(versioned.headers["cache-control"], "public, max-age=31536000, immutable");

  assert.deepEqual(merged(JSON.parse(first.body).plugins, state.body.plugins), whole.body.plugins);
  context.diagnostic(`GET /plugins ${bytes(whole.body)} bytes, ?state=1 ${bytes(state.body)} bytes, catalogue ${first.body.length} bytes once a release, then 304 with ${again.body.length}`);
});

test("a change asked with state=1 answers the home's state, which with the catalogue says what the whole list then says", async (context) => {
  const served = await app.inject({ method: "GET", url: "/api/plugins/catalogue" });
  const catalogue = JSON.parse(served.body).plugins;
  const added = await pat.post(`${home.url}/plugins/notion/install?state=1`);
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.deepEqual(added.body.plugins.map((plugin) => plugin.id).sort(), ["github", "gmail", "notion"], "only the apps with something of the home's");
  const whole = await pat.get(`${home.url}/plugins`);
  assert.deepEqual(merged(catalogue, added.body.plugins), whole.body.plugins);
  assert.deepEqual([added.body.skills, `"${added.body.catalogue}"`], [undefined, served.headers.etag], "without the skills, which only the list's own read carries, naming the catalogue it goes with");

  const switched = await pat.put(`${home.url}/plugins/gmail/actions/read_email?state=1`, { enabled: false });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  assert.deepEqual(merged(catalogue, switched.body.plugins), (await pat.get(`${home.url}/plugins`)).body.plugins);
  context.diagnostic(`POST install ${bytes(whole.body)} bytes as the whole list, ${bytes(added.body)} bytes with state=1`);

  const removed = await pat.delete(`${home.url}/plugins/notion`);
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(removed.body.plugins.length, catalogue.length, "asked without state=1, a change still answers the whole list");
  await pat.put(`${home.url}/plugins/gmail/actions/read_email`, { enabled: true });
});
