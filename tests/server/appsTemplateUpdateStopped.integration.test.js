import assert from "node:assert/strict";
import test from "node:test";
import { createTemplateFollow, withTemplateState } from "../../packages/apps/src/server/templateFollow.js";
import { appsHome } from "../support/appsHome.mjs";

// Has updates (D-162) takes an app's update in one transaction, its claim of the new version with it: a server that stops
// part way (D-19) leaves the app as it was, still having its update, never marked current with its old screens.

test("an update whose server stops part way leaves the app still having its update", async (context) => {
  const home = await appsHome(context, { slug: "apps-tpl-stopped" });
  const { knex, apps: capability, userId, workspaceId, options, ctx: ctxOf, handles } = home;
  const { apps, registry, catalog, scripts, gate } = capability;
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  const { app } = await capability.installTemplate(ctx, "budget");
  await apps.publish(ctx.actor, app.slug, { canManage: true }, options);
  await knex("apps").where({ workspace_id: workspaceId, slug: app.slug }).update({ template_version: "older" });
  const hasUpdate = async () => withTemplateState((await apps.get(app.slug, {}, options)).app).templateUpdate;

  // Its server stops while saving the new screens: the update's work goes no further until the server's end ends it.
  let entered;
  const saving = new Promise((resolve) => (entered = resolve));
  let stop;
  const stopped = new Promise((_resolve, reject) => (stop = reject));
  const stopping = { ...apps, saveDraft: async () => { entered(); return stopped; } };
  const updating = { registry, apps: stopping, catalog, scripts, gate, connected: null, appTests: null, roleOf: async () => "owner" };
  const follow = createTemplateFollow({ resources: handles, apps: stopping, updating, connected: () => null });
  const taking = follow.takeUpdate(app.slug, ctx.actor, options).catch((error) => error);
  await saving;
  try {
    assert.equal(await hasUpdate(), true, "while its update is under way, nobody else sees it current");
  } finally {
    // Its connection ends with the server: what the update held goes with it.
    stop(new Error("the server stopped"));
    await taking;
  }
  assert.equal(await hasUpdate(), true, "it still has its update");
});
