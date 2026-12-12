import assert from "node:assert/strict";
import test from "node:test";
import { makeEvalHome, makeEvalPerson } from "../../scripts/agentEvalDatabase.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Our side of the agent evals (scripts/agent-evals-ours.mjs) works as a person and in homes it makes itself on its own
// database, never as whichever user that database holds first: here they are made on this file's copy, which holds the
// three test users, as the evaluations' copy does.

/** A Knex on this file's database, and a cleanup stack for what a test makes there. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  return { knex, cleanup };
}

test("our agent evals make a person of their own, not one of the users the database already holds", async (context) => {
  const { knex, cleanup } = await setup(context);
  const before = (await knex("users").orderBy("id").select("id")).map((row) => String(row.id));
  const { userId, homeId } = await makeEvalPerson(knex);
  cleanup.after(() => knex("users").where({ id: userId }).del());
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());

  assert.equal(before.includes(userId), false);
  const person = await knex("users").where({ id: userId }).first("auth_provider", "display_name", "email");
  assert.equal(person.auth_provider, "test");
  assert.equal(person.display_name, "Eval");
  assert.match(person.email, /^eval-[0-9a-f]{8}@example\.test$/u);
});

test("our agent evals' person owns the home the folder cases' bots are made in, with its settings", async (context) => {
  const { knex, cleanup } = await setup(context);
  const { userId, homeId } = await makeEvalPerson(knex);
  cleanup.after(() => knex("users").where({ id: userId }).del());
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());

  const home = await knex("workspaces").where({ id: homeId }).first("owner_user_id", "is_personal", "name");
  assert.deepEqual({ ...home, owner_user_id: String(home.owner_user_id) }, { owner_user_id: userId, is_personal: false, name: "Eval" });
  const members = await knex("workspace_memberships").where({ workspace_id: homeId }).select("user_id", "role_sid", "status");
  assert.deepEqual(members.map((row) => ({ ...row, user_id: String(row.user_id) })), [{ user_id: userId, role_sid: "owner", status: "active" }]);
  assert.equal((await knex("workspace_settings").where({ workspace_id: homeId })).length, 1);
});

test("an app case's throwaway home is the evals' person's own, owned, with its settings", async (context) => {
  const { knex, cleanup } = await setup(context);
  const { userId, homeId } = await makeEvalPerson(knex);
  cleanup.after(() => knex("users").where({ id: userId }).del());
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());
  const caseHome = await makeEvalHome(knex, { userId, slug: "eval-to-do-list-1", name: "Eval to-do-list" });
  cleanup.after(() => knex("workspaces").where({ id: caseHome }).del());

  const home = await knex("workspaces").where({ id: caseHome }).first("slug", "name", "owner_user_id");
  assert.deepEqual({ ...home, owner_user_id: String(home.owner_user_id) }, { slug: "eval-to-do-list-1", name: "Eval to-do-list", owner_user_id: userId });
  const members = await knex("workspace_memberships").where({ workspace_id: caseHome }).select("user_id", "role_sid", "status");
  assert.deepEqual(members.map((row) => ({ ...row, user_id: String(row.user_id) })), [{ user_id: userId, role_sid: "owner", status: "active" }]);
  assert.equal((await knex("workspace_settings").where({ workspace_id: caseHome })).length, 1);
});
