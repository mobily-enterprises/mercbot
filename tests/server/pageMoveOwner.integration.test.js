import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import test from "node:test";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { createPages } from "../../packages/files/src/server/pages.js";
import { registerRoutes } from "../../packages/files/src/server/registerRoutes.js";
import { memberOptions } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A page's versions belong to the bot whose folder holds it (D-74): a page in a bot's folder lists and restores that
// bot's versions at its path. A person's plain move (POST …/files/move) from the home's folder into the bot's folder
// of the place it names makes the page that bot's, versions and all, so another bot's own page at the same path never
// lists the moved page's versions, nor Restore puts their content into it. Moves out of a bot's folder, and Move to…
// between two bots' folders (fileTransfer.js, which names the destination's bot), keep the page's own history.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const SHARED = "/files/shared/Pages/plan.html";
const MINE = "/files/bot/Pages/plan.html";

async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const userId = String((await knex("users").orderBy("id").first()).id);
  const [home] = await knex("workspaces").insert({ slug: `moves-${randomBytes(5).toString("hex")}`, name: "Moves", owner_user_id: userId, is_personal: false }).returning("id");
  const homeId = String(home.id);
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: userId, role_sid: "owner", status: "active" });
  const bot = async (name) => String((await knex("bots").insert({ workspace_id: homeId, made_by: userId, name, color: "#1E86FC" }).returning("id"))[0].id);
  const [paige, otto] = [await bot("Paige"), await bot("Otto")];
  const { records, features } = await ownedHandles(knex, cleanup, { "mercbot.files": FILES_OWNS });
  const { resources, systemContext } = features["mercbot.files"];
  const store = fileStoreIn(await tempFolder(cleanup, "mercbot-page-moves-"));
  const pages = createPages({ store, resources, systemContext, env: { AUTH_LOCAL_SESSION_SECRET: "page-moves-test-secret-0123456789abcdef" }, insecure: true });
  const inHome = { context: systemContext("the page moves test, as a person in the home").forWorkspace(homeId) };
  const routes = registeredRoutes((http) => registerRoutes(http, { files: { store, apps: null, storage: null, pages }, records, uploads: null }));

  /** The person's plain move in `botId`'s place (?bot=): the route's status and answer. */
  const move = (botId, from, to) => callRoute(routes.get("POST /api/w/:workspaceSlug/files/move").handler, {
    params: { workspaceSlug: `home-${homeId}` },
    query: { bot: botId },
    body: { from, to },
    headers: {},
    workspace: { id: homeId },
    user: { id: userId },
    callOptions: async () => memberOptions({ userId, homeId, role: "owner" })
  }, { status: 200 });
  /** `botId` saves a page at `given` reading `text`. */
  const save = (botId, given, text) => pages.save({ place: store.botPlace({ homeId, botId }), title: "Plan", slug: "plan", given, content: `<h1>Plan</h1><p>${text}</p>` });
  /** What a version's content says. */
  const said = (html) => /<p>([^<]*)<\/p>/u.exec(html)?.[1];
  /** The versions `botId`'s page at `path` lists, oldest first, each as what it says. */
  async function history(botId, path) {
    const { versions } = await pages.versions({ botId, path }, inHome);
    const rows = await knex("page_versions").whereIn("id", versions.map((version) => version.id)).orderBy("id").select("content");
    return rows.map((row) => said(row.content));
  }
  const ids = async (botId, path) => (await pages.versions({ botId, path }, inHome)).versions.map((version) => String(version.id)).reverse();
  const reads = async (botId, path) => said(await fs.readFile(await store.resolve(store.botPlace({ homeId, botId }), path), "utf8"));
  return { homeId, paige, otto, pages, move, save, history, ids, reads, inHome };
}

test("a shared page moved into a bot's folder becomes that bot's, and another bot's own page at that path never lists or restores its versions", async (context) => {
  const { homeId, paige, otto, pages, move, save, history, ids, reads, inHome } = await setup(context);
  // Paige wrote the home's plan, twice; Paige also keeps a page of her own at the path it is moved to.
  await save(paige, SHARED, "Shared plan, first");
  await save(paige, SHARED, "Shared plan, second");
  await save(paige, MINE, "Paige's own notes");
  const movedIds = await ids(paige, SHARED);

  // The person moves the home's plan into Otto's folder, in Otto's place.
  assert.deepEqual(await move(otto, SHARED, MINE), { status: 200, body: { path: MINE } });

  assert.deepEqual(await history(paige, MINE), ["Paige's own notes"], "Paige's own page lists only its own version");
  await assert.rejects(pages.restore({ homeId, botId: paige, path: MINE, versionId: movedIds[0], userId: null }, inHome), {
    statusCode: 404,
    message: "That version isn't there.",
    code: "files_page_version_not_found"
  });
  assert.equal(await reads(paige, MINE), "Paige's own notes", "nor does Restore put the moved page's content into it");
  assert.deepEqual(await history(otto, MINE), ["Shared plan, first", "Shared plan, second"], "the moved page keeps its own history in Otto's folder");
  assert.deepEqual(await ids(otto, MINE), movedIds);
});

test("a page moved out of a bot's folder into the home's keeps its history, listed for that bot only", async (context) => {
  const { paige, otto, move, save, history } = await setup(context);
  await save(otto, MINE, "Otto's plan, first");
  await save(otto, MINE, "Otto's plan, second");

  assert.deepEqual(await move(otto, MINE, SHARED), { status: 200, body: { path: SHARED } });

  assert.deepEqual(await history(otto, SHARED), ["Otto's plan, first", "Otto's plan, second"]);
  assert.deepEqual(await history(paige, SHARED), [], "another bot lists none of it");
  assert.deepEqual(await history(otto, MINE), [], "nor is any left at its old path");
});

test("a page moved from one bot's folder into another's (Move to…) becomes the other bot's, keeping its history", async (context) => {
  const { homeId, paige, otto, pages, save, history } = await setup(context);
  await save(paige, MINE, "Paige's plan, first");
  await save(paige, MINE, "Paige's plan, second");
  await save(otto, "/files/bot/Pages/other.html", "Otto's other page");

  // As Move to… tells pages, once the file has moved (fileTransfer.js): the source's bot, and the destination's.
  await pages.pathsChanged({ homeId, botId: paige, toBotId: otto, moves: [{ from: MINE, to: "/files/bot/Pages/moved.html" }] });

  assert.deepEqual(await history(otto, "/files/bot/Pages/moved.html"), ["Paige's plan, first", "Paige's plan, second"]);
  assert.deepEqual(await history(paige, "/files/bot/Pages/moved.html"), [], "Paige lists none of it");
  assert.deepEqual(await history(paige, MINE), [], "nor at its old path");
});
