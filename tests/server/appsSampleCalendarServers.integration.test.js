import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { createServerWith } from "../../server.js";
import { checkCopyEnv, signUpPerson } from "../support/templateCheck.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// Calendar, the sample app (D-277), comes to a new home with its starter apps (D-130) the first time the home is opened,
// with Planner, the bot it comes with as installing it brings it (D-144), as the app's bot: once, though the home's
// first pages open on two servers at once (D-15). Two real servers on one database, behind a "proxy" that sends each
// request to the next server in turn.
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");

const settings = Object.freeze({
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "sample-calendar-test-only-secret",
  NODE_ENV: "test",
  APP_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "0"
});

const servers = [];
let dataDir;
let knex;

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-sample-calendar-"));
  const runtimeEnv = await checkCopyEnv(settings, { database: process.env.DB_NAME, dataDir });
  for (let count = 0; count < 2; count += 1) servers.push(await createServerWith({ runtimeEnv }));
  knex = await connectTestDatabase();
});

after(async () => {
  for (const server of servers) await server.close();
  await knex?.destroy();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

/** The two servers behind one address: each request goes to the next one in turn, as a proxy sends them. */
function proxy() {
  let turn = 0;
  return { inject: (request) => servers[turn++ % servers.length].inject(request) };
}

test("a new home's first open, its pages on two servers at once, adds Calendar live with Planner as its bot, once", async () => {
  const person = await signUpPerson(proxy(), { email: `sample-calendar-${randomUUID()}@example.test` });
  const base = `/api/w/${person.home}/apps`;
  const opened = await Promise.all([person.request("GET", base), person.request("GET", base)]);
  assert.deepEqual(opened.map((answer) => answer.status), [200, 200], JSON.stringify(opened.map((answer) => answer.body)));
  const { body } = await person.request("GET", base);
  assert.deepEqual(body.apps.map((app) => app.name).sort(), ["Calendar", "Contacts", "To-dos"]);
  const calendar = body.apps.find((app) => app.name === "Calendar");
  assert.deepEqual([calendar.templateKey, calendar.liveVersionId !== null, calendar.draftVersionId], ["calendar", true, null]);

  const { id: homeId } = await knex("workspaces").where({ slug: person.home }).first("id");
  assert.deepEqual(await knex("apps").where({ workspace_id: homeId, template_key: "calendar" }).pluck("name"), ["Calendar"]);
  const planners = await knex("bots").where({ workspace_id: homeId, library_template: "planner" }).select("id", "name");
  assert.deepEqual(planners.map((bot) => bot.name), ["Planner"]);
  assert.equal(String((await knex("apps").where({ id: calendar.id }).first("bot_id")).bot_id), String(planners[0].id));

  // Ask Planner: the app's chat button opens the person's chat with Planner.
  const asked = await person.request("POST", `${base}/${calendar.slug}/bot-chat`, { json: {} });
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  assert.equal(asked.body.bot.name, "Planner");
});
