import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { teamById } from "../../packages/bots/src/server/teams.js";
import { createServer } from "../../server.js";
import { browser } from "../support/browser.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// Add a team (D-105) through its route (POST /api/w/<home>/teams/<team>), as someone outside the home: JSKIT answers a
// home the person isn't in as one that isn't there (404, workspaces.workspace.notFound), before the team is looked at,
// and no bot is made. The app's real routes on the disposable test database.
const runtimeEnv = {
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "teams-outsider-test-only-secret",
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
const PASSWORD = "Teams-outsider-test-password-2026!";

let app;
let knex;
const made = [];

before(async () => {
  knex = await connectTestDatabase();
  app = await createServer({ runtimeEnv });
});

after(async () => {
  await app?.close();
  await knex("bots").whereIn("workspace_id", made).del();
  await knex("workspace_memberships").whereIn("workspace_id", made).del();
  await knex("workspace_settings").whereIn("workspace_id", made).del();
  await knex("workspaces").whereIn("id", made).del();
  await knex?.destroy();
});

/** Someone registered and signed in, in a browser of their own. */
async function person(label) {
  const request = browser(app);
  assert.equal((await request("GET", "/api/session")).status, 200);
  const registered = await request("POST", "/api/register", { json: { email: `${label}-${randomUUID()}@example.test`, password: PASSWORD } });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  return request;
}

test("someone outside the home adding a team is answered 404, as for a home that isn't there, and nothing is made", async () => {
  const ann = await person("ann");
  const sam = await person("sam");
  const created = await ann("POST", "/api/workspaces", { json: { data: { type: "workspaces", attributes: { name: "Shop team" } } }, headers: { "content-type": JSON_API } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const slug = created.body.data.attributes.slug;
  const homeId = String(created.body.data.id);
  made.push(homeId);
  const bots = () => knex("bots").where({ workspace_id: homeId, is_main: false }).pluck("id");
  const before = await bots();

  const byOutsider = await sam("POST", `/api/w/${encodeURIComponent(slug)}/teams/family-home`, { json: { templates: teamById("family-home").templates.slice(0, 1) } });

  assert.deepEqual([byOutsider.status, byOutsider.body], [404, { error: "Workspace not found.", code: "workspaces.workspace.notFound", params: {} }]);
  assert.deepEqual(await bots(), before);
});
