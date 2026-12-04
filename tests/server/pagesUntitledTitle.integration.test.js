import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { describePage, readPage } from "../../packages/files/src/server/pageDocument.js";
import { createPages } from "../../packages/files/src/server/pages.js";

// A page with neither a title nor a heading is named by its file, without ".html", whichever way it is saved: an edit,
// a key given to it, a restored version.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const UNTITLED = "<!DOCTYPE html><html><head></head><body><p>Just a list.</p></body></html>";

/** A home with a bot, its pages on the test database, and an untitled page written at `name` in the bot's Pages. */
async function untitledPage(context, name) {
  const knex = await connectTestDatabase();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-untitled-page-test-"));
  const userId = String((await knex("users").first())?.id);
  const [home] = await knex("workspaces").insert({ slug: `untitled-${Date.now().toString(36)}`, name: "untitled", owner_user_id: userId, is_personal: false }).returning("id");
  const homeId = String(home.id);
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: homeId, name: "Paige", color: "#1E86FC" }).returning("id");
  const botId = String(bot.id);
  context.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex.destroy();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const { features } = await ownedHandles(knex, context, { "mercbot.files": FILES_OWNS });
  const { resources, systemContext } = features["mercbot.files"];
  const pages = createPages({ store, resources, systemContext, env: { AUTH_LOCAL_SESSION_SECRET: "pages-test-secret-0123456789abcdef" }, insecure: true });
  const place = store.placeFor({ homeId, chatId: "1", chatKind: "public", botId });
  const page = { homeId, botId, path: `/files/bot/Pages/${name}.html`, userId };
  const real = await store.resolve(place, page.path);
  await fs.mkdir(path.dirname(real), { recursive: true });
  await fs.writeFile(real, UNTITLED);
  return {
    knex,
    pages,
    place,
    page,
    options: { context: systemContext("the untitled page test").forWorkspace(homeId) },
    title: async () => describePage(readPage(await fs.readFile(real, "utf8"))).title
  };
}

test("an untitled page edited by a command is named by its file without .html", async (context) => {
  const { pages, place, page, title } = await untitledPage(context, "shopping");
  assert.equal((await pages.edited({ place, path: page.path })).title, "shopping");
  assert.equal(await title(), "shopping");
});

test("an untitled page given a key is named by its file without .html", async (context) => {
  const { pages, page, title } = await untitledPage(context, "errands");
  await pages.keyOf(page, { give: true });
  assert.equal(await title(), "errands");
});

test("an untitled version restored is named by its file without .html", async (context) => {
  const { knex, pages, page, options, title } = await untitledPage(context, "chores");
  const [version] = await knex("page_versions")
    .insert({ workspace_id: page.homeId, bot_id: page.botId, path: page.path, page_key: "an-older-key", kind: "save", content: UNTITLED })
    .returning("id");
  await pages.restore({ ...page, versionId: String(version.id) }, options);
  assert.equal(await title(), "chores");
});
