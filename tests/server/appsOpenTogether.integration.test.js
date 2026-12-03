import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// Opening an app (GET /apps/:slug, the speed pass): besides the app itself, its theme, tables, functions, copies' updates,
// the home's people and time zone, and its bot and chat are read together, as none needs another's answer: several of
// their statements are on their way at once (one at a time before), and they are the same 7 statements.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("opening an app sends its reads together, the same 7 statements", async (context) => {
  const home = await appsHome(context, { slug: "open-together" });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app, errors } = await home.apps.installTemplate(ctx, "shopping_list", {});
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const owner = home.browser({ member: { userId: home.userId, workspace: home.workspace } });
  const url = `/api/w/${home.workspace.slug}/apps/${app.slug}`;
  assert.equal((await owner("GET", url)).status, 200, "its first open, which fills the server's caches");
  let [inFlight, most, statements] = [0, 0, 0];
  const sent = () => {
    statements += 1;
    inFlight += 1;
    most = Math.max(most, inFlight);
  };
  const answered = () => (inFlight -= 1);
  home.knex.on("query", sent).on("query-response", answered).on("query-error", answered);
  context.after(() => home.knex.removeListener("query", sent).removeListener("query-response", answered).removeListener("query-error", answered));
  for (let open = 0; open < 5; open += 1) assert.equal((await owner("GET", url)).status, 200);
  assert.deepEqual([statements / 5, most > 1], [7, true], `statements an open, and the most on their way at once (${most})`);
});
