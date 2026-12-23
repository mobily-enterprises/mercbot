import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test, { after, before } from "node:test";
import { chromium } from "@playwright/test";
import { makeEvalHome } from "../../scripts/agentEvalDatabase.mjs";
import { startLookServer } from "../../scripts/agentEvalServer.mjs";
import { chromiumOf } from "../../packages/apps/src/server/screenPictures.js";
import { hostingSkip } from "../support/hostingSkip.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// Our side of the agent evals (scripts/agent-evals-ours.mjs) lets a Builder's look (app_try, D-334) draw: the app's own
// server, started in the run's process on 127.0.0.1, draws a draft screen as the eval person, who signed up on it, so
// its one-off sign-in (draftPictures.js) has an account to sign in. The server reads its database as it starts, so this
// file runs in the database suite.

const CHROMIUM = chromiumOf(process.env) || chromium.executablePath();
const skip = hostingSkip(existsSync(CHROMIUM) ? [] : ["Playwright's Chromium (npx playwright install chromium)"]);

let server;
let knex;
let person;
let home;

/** A PNG's width, from its header. */
const widthOf = (png) => png.readUInt32BE(16);

before(async () => {
  if (skip) return;
  knex = await connectTestDatabase();
  server = await startLookServer({ env: testServerEnv(), chromium: CHROMIUM });
  person = await server.signUp();
  home = await makeEvalHome(knex, { userId: person, slug: `eval-look-${Date.now().toString(36)}`, name: "Eval look" });
});

after(async () => {
  await server?.close();
  if (home) await knex("workspaces").where({ id: home }).del();
  if (person) await knex("users").where({ id: person }).del();
  await knex?.destroy();
});

test("the evals' look server listens on loopback alone", { skip }, () => {
  assert.match(server.origin, /^http:\/\/127\.0\.0\.1:\d+$/u);
});

test("the evals' person signed up on the look server has an account its one-off sign-in finds", { skip }, async () => {
  const user = await knex("users").where({ id: person }).first("auth_provider", "auth_provider_user_sid", "email");
  const account = await knex("auth_local_users").whereRaw("lower(email) = ?", [user.email.toLowerCase()]).first("id");
  assert.deepEqual(
    { provider: user.auth_provider, sid: user.auth_provider_user_sid },
    { provider: "local", sid: String(account.id) }
  );
});

test("the evals' person signed up on the look server has given a country, so their pages open without asking where they are", { skip }, async () => {
  const given = await knex("person_countries").where({ user_id: person }).pluck("country");
  assert.deepEqual(given, ["US"]);
});

test("the evals' look server draws a Builder's draft screen as the person it works for, at a phone's width", { skip }, async () => {
  const options = requestContextOptions({
    user: { id: person },
    workspace: { id: home },
    membership: { roleSid: "owner" },
    permissions: ["workspace.settings.update"]
  });
  const actor = { type: "person", id: person, name: "Eval" };
  await server.apps.apps.createApp(actor, { name: "Notes" }, options);
  const saved = await server.apps.apps.saveDraft(actor, "notes", { home: "main", screens: { main: { content: [{ type: "text", value: "Hello" }] } } }, "", options);
  assert.deepEqual(saved.errors, []);

  const png = await server.apps.screenPictures.drawDraft({ options }, { slug: "notes", person });
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.equal(widthOf(png), 390);
});
