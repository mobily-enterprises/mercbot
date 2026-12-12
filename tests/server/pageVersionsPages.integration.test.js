import assert from "node:assert/strict";
import test from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { createPages } from "../../packages/files/src/server/pages.js";

// A page's versions (D-63, D-74) come a page at a time, newest first, as an app's do: every version is kept, so a page
// saved more often than one page holds still reaches its oldest, to read and Restore, through `before`.

test("a page's versions come 50 at a time, newest first, and the older ones follow", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const dir = await tempFolder(cleanup, "mercbot-page-versions-");
  const userId = String((await knex("users").first())?.id);
  const [home] = await knex("workspaces").insert({ slug: `page-versions-${Date.now().toString(36)}`, name: "Versions", owner_user_id: userId, is_personal: false }).returning("id");
  const homeId = String(home.id);
  cleanup.after(() => knex("workspaces").where("id", homeId).del());
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: homeId, name: "Paige", color: "#1E86FC" }).returning("id");
  const botId = String(bot.id);
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const { features } = await ownedHandles(knex, cleanup, { "mercbot.files": FILES_OWNS });
  const { resources, systemContext } = features["mercbot.files"];
  const pages = createPages({ store, resources, systemContext, env: { AUTH_LOCAL_SESSION_SECRET: "pages-test-secret-0123456789abcdef" }, insecure: true });
  const options = { context: systemContext("the page versions test, as a person in the home").forWorkspace(homeId) };
  const page = { homeId, botId, path: "/files/bot/Pages/diary.html" };

  // 55 saves of one page, oldest first.
  const ids = (await knex("page_versions").insert(Array.from({ length: 55 }, (_, at) => ({
    workspace_id: homeId, bot_id: botId, path: page.path, page_key: "diarykey00000001", kind: "save", content: `<p>${at + 1}</p>`
  }))).returning("id")).map((row) => String(row.id));

  const first = await pages.versions(page, options);
  assert.deepEqual(first.versions.map((version) => version.id), ids.slice(5).reverse(), "the newest 50, newest first");
  assert.deepEqual(first.versions.map((version) => version.current), [true, ...Array(49).fill(false)]);
  assert.equal(first.more, true);

  const rest = await pages.versions({ ...page, before: first.versions.at(-1).id }, options);
  assert.deepEqual(rest.versions.map((version) => version.id), ids.slice(0, 5).reverse(), "the 5 oldest, which one page left out");
  assert.deepEqual(rest.versions.map((version) => version.current), [false, false, false, false, false]);
  assert.equal(rest.more, false);

  // The oldest can be restored, as the newest now, and the first page shows it.
  const restored = await pages.restore({ ...page, userId, versionId: ids[0] }, options);
  assert.deepEqual(restored.versions.slice(0, 2).map((version) => [version.kind, version.current]), [["restore", true], ["save", false]]);
  assert.equal(restored.more, true);

  await assert.rejects(pages.versions({ ...page, before: "latest" }, options), { statusCode: 400, code: "files_page_before_invalid" });
});
