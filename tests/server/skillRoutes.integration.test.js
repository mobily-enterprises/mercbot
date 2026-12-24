import assert from "node:assert/strict";
import test from "node:test";
import { registerRoutes } from "../../packages/integrations/src/server/registerRoutes.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { startIntegrations } from "../support/ownedHandles.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { homeOfPeople, separateHome } from "../support/homes.mjs";

// A person's private skill is theirs in a home (D-112): Connect apps saves and deletes it through the routes of the
// home it's open in, each called as JSKIT calls a route of its kind (the home only on a home's route), and the same
// person's skill in another home isn't reached from there. Against the disposable test database.

const SAVE = "PATCH /api/w/:workspaceSlug/skills/:skillId";
const DELETE = "DELETE /api/w/:workspaceSlug/skills/:skillId";

test("a private skill is saved and deleted through its home's routes, and another home's skill isn't reached", async (context) => {
  const knex = await connectTestDatabase();
  const pat = String((await knex("users").orderBy("id").first()).id);
  const homes = [await separateHome(knex, pat), await separateHome(knex, pat)];
  context.after(async () => {
    await knex("workspaces").whereIn("id", homes).del();
    await knex.destroy();
  });
  const [here, there] = await knex("user_skills")
    .insert(homes.map((homeId, index) => ({ workspace_id: homeId, user_id: pat, name: `Skill ${index + 1}`, description: "", instructions: "Steps." })))
    .returning("id");
  const { integrations } = await startIntegrations(knex, context, { catalogue: [] });
  const routes = registeredRoutes((http) => registerRoutes(http, { integrations, catalogue: [], env: {} }));
  const home = await knex("workspaces").where({ id: homes[0] }).first();

  /** `route` called for Pat in the first home, as JSKIT calls a route of its visibility: its status and answer. */
  async function call(route, skillId, body = {}) {
    const found = routes.get(route);
    assert.ok(found, `${route} is a route`);
    assert.equal(found.meta.visibility, "workspace_user", `${route} is the home's`);
    const request = { user: { id: pat }, workspace: { id: home.id, slug: home.slug } };
    return callRoute(found.handler, { params: { workspaceSlug: home.slug, skillId: String(skillId) }, body, callOptions: async () => requestContextOptions(request) });
  }

  const saved = await call(SAVE, here.id, { name: "Weekly report" });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.skill.name, "Weekly report");
  assert.equal((await knex("user_skills").where({ id: here.id }).first()).name, "Weekly report");

  assert.equal((await call(SAVE, there.id, { name: "Not from here" })).status, 404, "the other home's skill isn't saved from this one");
  assert.equal((await call(DELETE, there.id)).status, 404, "nor deleted");
  assert.equal((await knex("user_skills").where({ id: there.id }).first()).name, "Skill 2");

  assert.deepEqual(await call(DELETE, here.id), { status: 200, body: { deleted: String(here.id) } });
  assert.equal(await knex("user_skills").where({ id: here.id }).first(), undefined);
});

test("another person's skill in the same home isn't saved or deleted by a member, nor by the home's owner: it stays as it was", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const { homeId, people: [olive, pat, kim] } = await homeOfPeople({ knex, cleanup }, [{ name: "Olive" }, { name: "Pat" }, { name: "Kim" }], { name: "Skills", slug: "skills" });
  const [patSkill] = await knex("user_skills")
    .insert({ workspace_id: homeId, user_id: pat, name: "Pat's report", description: "", instructions: "Pat's steps." })
    .returning("id");
  const { integrations } = await startIntegrations(knex, cleanup, { catalogue: [] });
  const routes = registeredRoutes((http) => registerRoutes(http, { integrations, catalogue: [], env: {} }));
  const home = await knex("workspaces").where({ id: homeId }).first();
  const call = (route, userId, permissions, body = {}) => callRoute(routes.get(route).handler, {
    params: { workspaceSlug: home.slug, skillId: String(patSkill.id) },
    body,
    callOptions: async () => requestContextOptions({ user: { id: userId }, workspace: { id: home.id, slug: home.slug }, permissions })
  });
  const before = await knex("user_skills").where({ id: patSkill.id }).first();
  for (const [who, userId, permissions] of [["a member", kim, []], ["the home's owner", olive, ["workspace.settings.update"]]]) {
    for (const [route, body] of [[SAVE, { name: "Taken", instructions: "Other steps." }], [DELETE, {}]]) {
      const answer = await call(route, userId, permissions, body);
      assert.deepEqual([answer.status, answer.body?.code], [404, "integrations_skill_not_found"], `${who}: ${route}`);
    }
  }
  assert.deepEqual(await knex("user_skills").where({ id: patSkill.id }).first(), before, "Pat's skill is as it was");
});

test("a skill deleted meanwhile, saved or deleted again from a page still showing it, says it's gone", async (context) => {
  const knex = await connectTestDatabase();
  const pat = String((await knex("users").orderBy("id").first()).id);
  const homeId = await separateHome(knex, pat);
  context.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex.destroy();
  });
  const [gone] = await knex("user_skills")
    .insert({ workspace_id: homeId, user_id: pat, name: "Old skill", description: "", instructions: "Steps." })
    .returning("id");
  await knex("user_skills").where({ id: gone.id }).del();
  const { integrations } = await startIntegrations(knex, context, { catalogue: [] });
  const as = requestContextOptions({ user: { id: pat }, workspace: { id: homeId } });
  const said = "That skill isn't there any more: it was deleted, perhaps in another tab.";
  await assert.rejects(integrations.updateSkill(gone.id, { name: "Renamed" }, as), { statusCode: 404, code: "integrations_skill_not_found", message: said });
  await assert.rejects(integrations.deleteSkill(gone.id, as), { statusCode: 404, code: "integrations_skill_not_found", message: said });
});

test("a skill renamed to nothing is refused in words, and keeps its name", async (context) => {
  const knex = await connectTestDatabase();
  const pat = String((await knex("users").orderBy("id").first()).id);
  const homeId = await separateHome(knex, pat);
  context.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex.destroy();
  });
  const [skill] = await knex("user_skills")
    .insert({ workspace_id: homeId, user_id: pat, name: "Weekly report", description: "", instructions: "Steps." })
    .returning("id");
  const { integrations } = await startIntegrations(knex, context, { catalogue: [] });
  const as = requestContextOptions({ user: { id: pat }, workspace: { id: homeId } });
  await assert.rejects(integrations.updateSkill(skill.id, { name: "   " }, as), {
    statusCode: 400, code: "integrations_skill_name_missing", message: "A skill needs a name."
  });
  assert.equal((await knex("user_skills").where({ id: skill.id }).first()).name, "Weekly report");
});
