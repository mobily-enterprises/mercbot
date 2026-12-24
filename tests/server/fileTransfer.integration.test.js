import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createMediaGuard } from "../../packages/account/src/server/mediaCheck.js";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { FilesError, createFileStore } from "../../packages/files/src/server/fileStore.js";
import { createFileTransfer } from "../../packages/files/src/server/fileTransfer.js";
import { createMediaChecks } from "../../packages/files/src/server/mediaChecks.js";
import { pageKeyOf, readPage } from "../../packages/files/src/server/pageDocument.js";
import { createPages } from "../../packages/files/src/server/pages.js";
import { registerRoutes } from "../../packages/files/src/server/registerRoutes.js";
import { memberOptions } from "../support/botRecords.mjs";
import { PICTURE } from "../support/browser.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { newHome, newPeople } from "../support/homes.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { queriesAndAnswer, queriesDuring } from "../support/queryCount.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Copy to… and Move to… (D-120) as a person's request reaches them, on the bots' records and the test database: the
// places a person can open, copying and moving between the home's files, a bot's and a chat's in every direction, from
// one room to another, names already taken, a page that moves or is copied, pictures queued for a copy's check, and every
// refusal: a place they can't open, a file that isn't there, onto itself, into an archived chat, while the home's files
// move storage, and a private chat's file going wider without their yes.

/** The files routes as FilesFeature registers them, called as `userId` in home `homeId`: what each answered, 200 unless it said. */
function filesRoutes(files) {
  const routes = registeredRoutes((http) => registerRoutes(http, { files, records: null, uploads: null }));
  return async function call(method, route, { homeId, userId, query = {}, body = undefined }) {
    const request = { params: { workspaceSlug: `home-${homeId}` }, query, body, workspace: { id: homeId }, user: { id: userId }, callOptions: async () => memberOptions({ userId, homeId }) };
    const { status, body: answer } = await callRoute(routes.get(`${method} /api/w/:workspaceSlug/files${route}`).handler, request, { status: 200 });
    return { status, body: answer };
  };
}

/** A home of Anna (owner) and Ben, two bots, and the chats the tests move files between; everything removed after. */
async function transferHome(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const [anna, ben] = (await knex("users").orderBy("id").limit(2).pluck("id")).map(String);
  assert.ok(ben, "the test database needs two users");
  const homes = [];
  // Removed with what they hold, below.
  const home = async (name, people) => {
    const { homeId } = await newHome({ knex }, people[0], { members: people.slice(1), name, slug: name });
    homes.push(homeId);
    return homeId;
  };
  const bot = async (homeId, name, extra = {}) => String((await knex("bots").insert({ workspace_id: homeId, made_by: anna, name, color: "#1E86FC", ...extra }).returning("id"))[0].id);
  const volume = await tempFolder(cleanup, "mercbot-transfer-");
  cleanup.after(async () => {
    await knex("media_checks").whereIn("workspace_id", homes).del();
    await knex("workspaces").whereIn("id", homes).del();
  });
  const { records, features } = await ownedHandles(knex, cleanup, { "mercbot.files": FILES_OWNS });
  const { resources, systemContext } = features["mercbot.files"];
  // While `moving.on`, the home's files are being moved to other storage (D-80): only reading is let through.
  const moving = { on: false };
  // How often the store asked where the home keeps its files (a read of its storage row in Mercbot) and sent them on.
  const asked = { storage: 0, settled: 0 };
  const ownStorage = async (_homeId, { reading }) => {
    asked.storage += 1;
    if (moving.on && !reading) throw new FilesError(409, "This home's files are being moved.", { code: "files_storage_moving" });
    return null;
  };
  const settle = async () => {
    asked.settled += 1;
  };
  const store = createFileStore({ root: "", fallback: volume, ownStorage, settle, explain: async () => {} });
  const pages = createPages({ store, resources, systemContext, env: { AUTH_LOCAL_SESSION_SECRET: "transfer-test-secret-0123456789abcdef" }, insecure: true });
  // The copy's checker allows everything; what matters is what's queued for it.
  const checker = { check: async () => ({ verdict: "allow" }), checkText: async () => ({ verdict: "allow" }) };
  const media = createMediaChecks({ guard: createMediaGuard(checker), mediaChecks: resources.mediaChecks, systemContext, store, records: null, notices: null });
  const files = { store, pages, media, apps: null, storage: null };
  const call = filesRoutes({ ...files, transfer: createFileTransfer({ files, records }) });

  const homeId = await home("Rossi", [anna, ben]);
  const [tripbot, chef] = [await bot(homeId, "Tripbot"), await bot(homeId, "Chef")];
  const family = await seedChat(knex, { homeId, kind: "public", title: "Family", people: [anna, ben], bots: [tripbot] });
  // Anna's private room, and another with Ben in it too.
  const plans = await seedChat(knex, { homeId, kind: "private", title: "Plans", people: [anna] });
  const duo = await seedChat(knex, { homeId, kind: "private", title: "Duo", people: [anna, ben] });
  /** A file at `virtualPath` of a place (the store's), with `text` in it. */
  const put = async (place, virtualPath, text = virtualPath) => {
    const real = await store.resolve(store.widened(place), virtualPath);
    await fs.mkdir(path.dirname(real), { recursive: true });
    await fs.writeFile(real, text);
    return real;
  };
  /** The text of a file of a place, or null when it isn't there. */
  const read = async (place, virtualPath) => fs.readFile(await store.resolve(place, virtualPath, { reading: true }), "utf8").catch(() => null);
  const places = {
    home: store.homePlace(homeId),
    bot: (botId) => store.botPlace({ homeId, botId }),
    chat: (chatId) => store.placeFor({ homeId, chatId })
  };
  /** Anna's (or `userId`'s) transfer. */
  const transfer = (body, userId = anna) => call("POST", "/transfer", { homeId, userId, body });
  return { knex, cleanup, records, anna, ben, home, bot, homeId, tripbot, chef, family, plans, duo, put, read, places, transfer, call, moving, asked, store, pages };
}

const said = (answer) => [answer.status, answer.body?.code];

test("files copy and move between the home's, a bot's and a chat's files, every way, and between rooms", async (context) => {
  const f = await transferHome(context);
  const home = { kind: "home" };
  const bot = { kind: "bot", botId: f.tripbot };
  const family = { kind: "chat", chatId: f.family.id };
  const hops = [
    [home, "/files/shared", f.places.home, bot, "/files/bot", f.places.bot(f.tripbot)],
    [bot, "/files/bot", f.places.bot(f.tripbot), family, "/files/chat", f.places.chat(f.family.id)],
    [family, "/files/chat", f.places.chat(f.family.id), home, "/files/shared", f.places.home],
    [home, "/files/shared", f.places.home, family, "/files/chat", f.places.chat(f.family.id)],
    [family, "/files/chat", f.places.chat(f.family.id), bot, "/files/bot", f.places.bot(f.tripbot)],
    [bot, "/files/bot", f.places.bot(f.tripbot), home, "/files/shared", f.places.home]
  ];
  for (const [index, [from, fromRoot, fromPlace, to, toRoot, toPlace]] of hops.entries()) {
    for (const mode of ["copy", "move"]) {
      const name = `${mode}-${index}.txt`;
      await f.put(fromPlace, `${fromRoot}/${name}`, `${mode} ${index}`);
      const answer = await f.transfer({ mode, from: { place: from, path: `${fromRoot}/${name}` }, to: { place: to, folder: toRoot } });
      assert.deepEqual([answer.status, answer.body], [200, { path: `${toRoot}/${name}` }], `${mode} ${from.kind} → ${to.kind}`);
      assert.equal(await f.read(toPlace, `${toRoot}/${name}`), `${mode} ${index}`, "it arrived");
      assert.equal(await f.read(fromPlace, `${fromRoot}/${name}`), mode === "copy" ? `${mode} ${index}` : null, "a copy keeps the original, a move doesn't");
    }
  }

  // A whole folder, into a folder of another public room of Anna's, sub-folders and all (one she only reads takes nothing
  // in: "someone who reads a public room without joining it…" below).
  const lobby = await seedChat(f.knex, { homeId: f.homeId, kind: "public", title: "Lobby", people: [f.ben, f.anna] });
  await f.put(f.places.chat(f.family.id), "/files/chat/Trip/days/monday.txt", "Rome");
  await f.put(f.places.chat(f.family.id), "/files/chat/Trip/budget.txt", "300");
  await f.put(f.places.chat(lobby.id), "/files/chat/Shared/.keep", "");
  const folder = await f.transfer({ mode: "move", from: { place: family, path: "/files/chat/Trip" }, to: { place: { kind: "chat", chatId: lobby.id }, folder: "/files/chat/Shared" } });
  assert.deepEqual([folder.status, folder.body], [200, { path: "/files/chat/Shared/Trip" }]);
  assert.deepEqual(await Promise.all(["/files/chat/Shared/Trip/days/monday.txt", "/files/chat/Shared/Trip/budget.txt"].map((at) => f.read(f.places.chat(lobby.id), at))), ["Rome", "300"]);
  assert.equal(await f.read(f.places.chat(f.family.id), "/files/chat/Trip/budget.txt"), null);

  // Private to private: Plans (Anna's alone) to another room of hers alone needs no yes.
  const notes = await seedChat(f.knex, { homeId: f.homeId, kind: "private", title: "Notes", people: [f.anna] });
  await f.put(f.places.chat(f.plans.id), "/files/chat/idea.txt", "idea");
  const narrow = await f.transfer({ mode: "copy", from: { place: { kind: "chat", chatId: f.plans.id }, path: "/files/chat/idea.txt" }, to: { place: { kind: "chat", chatId: notes.id }, folder: "/files/chat" } });
  assert.deepEqual([narrow.status, narrow.body], [200, { path: "/files/chat/idea.txt" }]);

  // A folder that isn't there yet is made: "Add from files…" copies into a chat's Uploads before it has any.
  await f.put(f.places.home, "/files/shared/photo.txt", "photo");
  const intoUploads = await f.transfer({ mode: "copy", from: { place: home, path: "/files/shared/photo.txt" }, to: { place: { kind: "chat", chatId: notes.id }, folder: "/files/chat/Uploads" } });
  assert.deepEqual([intoUploads.status, intoUploads.body], [200, { path: "/files/chat/Uploads/photo.txt" }]);
  assert.equal(await f.read(f.places.chat(notes.id), "/files/chat/Uploads/photo.txt"), "photo");

  // A name already taken there gets a number, before its extension, each time.
  await f.put(f.places.home, "/files/shared/report.pdf", "one");
  for (const expected of ["/files/chat/report.pdf", "/files/chat/report (2).pdf", "/files/chat/report (3).pdf"]) {
    const copied = await f.transfer({ mode: "copy", from: { place: home, path: "/files/shared/report.pdf" }, to: { place: family, folder: "/files/chat" } });
    assert.deepEqual(copied.body, { path: expected });
  }
});

test("a record's Database file copies out to another place, as the file browser's Database files name it, and never moves", async (context) => {
  const f = await transferHome(context);
  // Only the records write Database files (D-130): the file is put where a record's write puts it.
  const { db } = await f.store.prepare(f.places.home, { reading: true });
  await fs.mkdir(path.join(db, "tables", "invoices", "7", "scan"), { recursive: true });
  await fs.writeFile(path.join(db, "tables", "invoices", "7", "scan", "bill.txt"), "bill");
  const from = { place: { kind: "home" }, path: "/files/db/tables/invoices/7/scan/bill.txt" };

  const copied = await f.transfer({ mode: "copy", from, to: { place: { kind: "bot", botId: f.tripbot }, folder: "/files/bot" } });
  assert.deepEqual([copied.status, copied.body], [200, { path: "/files/bot/bill.txt" }]);
  assert.equal(await f.read(f.places.bot(f.tripbot), "/files/bot/bill.txt"), "bill");
  const moved = await f.transfer({ mode: "move", from, to: { place: { kind: "home" }, folder: "/files/shared" } });
  assert.deepEqual(said(moved), [403, "files_db_protected"]);
  assert.equal(await f.read(f.places.home, "/files/db/tables/invoices/7/scan/bill.txt"), "bill", "a record's file stays where its record names it");
  assert.equal(await f.read(f.places.home, "/files/shared/bill.txt"), null);
});

/** Anna's private room Plans, with plan.txt in it, and the same file in the home's files. */
async function planned(context) {
  const f = await transferHome(context);
  await f.put(f.places.chat(f.plans.id), "/files/chat/plan.txt", "Rome in May");
  await f.put(f.places.home, "/files/shared/plan.txt", "Rome in May");
  const plans = { kind: "chat", chatId: f.plans.id };
  return { ...f, plansPlace: plans, from: { place: plans, path: "/files/chat/plan.txt" } };
}

test("a private chat's file goes wider only with a yes, the question naming the place", async (context) => {
  const f = await transferHome(context);
  const plans = { kind: "chat", chatId: f.plans.id };
  await f.put(f.places.chat(f.plans.id), "/files/chat/plan.txt", "Rome in May");
  const from = { place: plans, path: "/files/chat/plan.txt" };

  // Out of Anna's private room to wherever someone who can't open it could see it: asked first, naming the place.
  const wider = [
    [{ kind: "home" }, "/files/shared", "Home files"],
    [{ kind: "bot", botId: f.tripbot }, "/files/bot", "Tripbot's files"],
    [{ kind: "chat", chatId: f.family.id }, "/files/chat", "Family"],
    [{ kind: "chat", chatId: f.duo.id }, "/files/chat", "Duo"]
  ];
  for (const [place, folder, words] of wider) {
    const asked = await f.transfer({ mode: "copy", from, to: { place, folder } });
    assert.deepEqual([asked.status, asked.body], [409, {
      error: `Everyone who can open ${words} will see this file. Continue?`,
      code: "files_wider_needs_confirm",
      params: { place: words }
    }], words);
    assert.equal((await f.transfer({ mode: "copy", from, to: { place, folder }, confirmed: "yes" })).status, 409, "only true confirms");
  }
  assert.equal(await f.read(f.places.home, "/files/shared/plan.txt"), null, "nothing was copied");
  const yes = await f.transfer({ mode: "copy", from, to: { place: { kind: "home" }, folder: "/files/shared" }, confirmed: true });
  assert.deepEqual([yes.status, yes.body], [200, { path: "/files/shared/plan.txt" }]);
});

test("a file of a chat with a bot goes wider only with a yes too", async (context) => {
  const f = await transferHome(context);
  const withBot = await seedChat(f.knex, { homeId: f.homeId, direct: { userId: f.anna, botId: f.tripbot } });
  await f.put(f.places.chat(withBot.id), "/files/chat/ticket.txt", "ticket");
  const fromBotChat = await f.transfer({ mode: "move", from: { place: { kind: "chat", chatId: withBot.id }, path: "/files/chat/ticket.txt" }, to: { place: { kind: "chat", chatId: f.family.id }, folder: "/files/chat" } });
  assert.deepEqual([fromBotChat.status, fromBotChat.body.params], [409, { place: "Family" }]);
  assert.equal(await f.read(f.places.chat(withBot.id), "/files/chat/ticket.txt"), "ticket", "nothing moved");
});

test("a place the person can't open, another home's bot and an id that isn't one are the same 404", async (context) => {
  const f = await planned(context);
  const { from, plansPlace: plans } = f;
  const away = await f.home("Away", [f.anna]);
  const awayBot = await f.bot(away, "Away");
  const notHere = [
    [{ mode: "copy", from, to: { place: { kind: "home" }, folder: "/files/shared" }, confirmed: true }, f.ben, "Ben's copy out of Anna's room"],
    [{ mode: "copy", from: { place: { kind: "home" }, path: "/files/shared/plan.txt" }, to: { place: plans, folder: "/files/chat" } }, f.ben, "Ben's copy into it"],
    [{ mode: "copy", from: { place: { kind: "home" }, path: "/files/shared/plan.txt" }, to: { place: { kind: "bot", botId: awayBot }, folder: "/files/bot" } }, f.anna, "another home's bot"],
    [{ mode: "copy", from: { place: { kind: "home" }, path: "/files/shared/plan.txt" }, to: { place: { kind: "chat", chatId: "1e3" }, folder: "/files/chat" } }, f.anna, "a chat id that isn't one"]
  ];
  for (const [body, userId, why] of notHere) assert.deepEqual(said(await f.transfer(body, userId)), [404, "files_place_not_found"], why);
});

test("copying a file that isn't there says it's gone", async (context) => {
  const f = await planned(context);
  const gone = await f.transfer({ mode: "copy", from: { place: { kind: "home" }, path: "/files/shared/nothing.txt" }, to: { place: f.plansPlace, folder: "/files/chat" } });
  assert.deepEqual(said(gone), [404, "files_file_gone"]);
});

test("a path outside its place's own folders reaches nothing", async (context) => {
  const f = await planned(context);
  const plans = f.plansPlace;
  const outside = await f.transfer({ mode: "copy", from: { place: { kind: "home" }, path: "/files/chat/plan.txt" }, to: { place: plans, folder: "/files/chat" } });
  assert.deepEqual(said(outside), [400, "files_path_outside"], "a path outside the place's own folder");
  const mismatched = [
    { mode: "copy", from: { place: { kind: "bot", botId: f.tripbot }, path: "/files/shared/plan.txt" }, to: { place: plans, folder: "/files/chat" } },
    { mode: "copy", from: { place: { kind: "home" }, path: "/files/shared/plan.txt" }, to: { place: { kind: "bot", botId: f.tripbot }, folder: "/files/shared" } },
    { mode: "copy", from: { place: { kind: "home" }, path: "/files/shared/plan.txt" }, to: { place: { kind: "home" }, folder: "/files/chat" } }
  ];
  for (const body of mismatched) assert.deepEqual(said(await f.transfer(body)), [400, "files_path_outside"], "a path whose folder isn't the place's kind");
});

// A move into the folder it's in, and a folder into itself or one of its own folders.
test("a move or copy onto itself is refused", async (context) => {
  const f = await planned(context);
  const home = { kind: "home" };
  await f.put(f.places.home, "/files/shared/Team/Inner/notes.txt", "notes");
  const same = [
    { mode: "move", from: { place: home, path: "/files/shared/plan.txt" }, to: { place: home, folder: "/files/shared" } },
    { mode: "move", from: { place: home, path: "/files/shared/Team" }, to: { place: home, folder: "/files/shared/Team" } },
    { mode: "move", from: { place: home, path: "/files/shared/Team" }, to: { place: home, folder: "/files/shared/Team/Inner" } },
    { mode: "copy", from: { place: home, path: "/files/shared/Team" }, to: { place: home, folder: "/files/shared/Team/Inner" } }
  ];
  for (const body of same) assert.deepEqual(said(await f.transfer(body)), [409, "files_transfer_same"], `${body.mode} ${body.from.path} → ${body.to.folder}`);
});

test("a copy beside its original is a copy, numbered", async (context) => {
  const f = await planned(context);
  const home = { kind: "home" };
  assert.deepEqual((await f.transfer({ mode: "copy", from: { place: home, path: "/files/shared/plan.txt" }, to: { place: home, folder: "/files/shared" } })).body, { path: "/files/shared/plan (2).txt" });
});

test("an archived chat takes nothing in and gives nothing up to a move, while a copy out of it is fine", async (context) => {
  const f = await planned(context);
  const home = { kind: "home" };
  await f.knex("conversations").where({ id: f.family.id }).update({ archived_at: f.knex.fn.now() });
  await f.put(f.places.chat(f.family.id), "/files/chat/old.txt", "old");
  const family = { kind: "chat", chatId: f.family.id };
  assert.deepEqual(said(await f.transfer({ mode: "copy", from: { place: home, path: "/files/shared/plan.txt" }, to: { place: family, folder: "/files/chat" } })), [409, "bots_chat_archived"]);
  assert.deepEqual(said(await f.transfer({ mode: "move", from: { place: family, path: "/files/chat/old.txt" }, to: { place: home, folder: "/files/shared" } })), [409, "bots_chat_archived"]);
  assert.equal((await f.transfer({ mode: "copy", from: { place: family, path: "/files/chat/old.txt" }, to: { place: home, folder: "/files/shared" } })).status, 200, "a copy out of it is fine");
});

// D-80: while the home's files are being moved to other storage, nothing is copied or moved.
test("nothing is copied or moved while the home's files move to other storage", async (context) => {
  const f = await planned(context);
  f.moving.on = true;
  assert.deepEqual(said(await f.transfer({ mode: "copy", from: { place: { kind: "home" }, path: "/files/shared/plan.txt" }, to: { place: { kind: "bot", botId: f.chef }, folder: "/files/bot" } })), [409, "files_storage_moving"]);
  f.moving.on = false;
  assert.equal(await f.read(f.places.bot(f.chef), "/files/bot/plan.txt"), null);
});

test("a path that climbs out of its place, or a link a bot planted in its files, reaches nothing outside the place", async (context) => {
  const f = await transferHome(context);
  const home = { kind: "home" };
  const tripbot = { kind: "bot", botId: f.tripbot };
  await f.put(f.places.home, "/files/shared/plan.txt", "plan");
  await f.put(f.places.chat(f.plans.id), "/files/chat/private.txt", "Anna's private room");

  // A path with "..", to leave the place's own folder: refused before anything is read or written.
  const climbing = [
    { mode: "copy", from: { place: home, path: "/files/shared/../chat/private.txt" }, to: { place: home, folder: "/files/shared" } },
    { mode: "copy", from: { place: home, path: "/files/shared/plan.txt" }, to: { place: home, folder: "/files/shared/.." } },
    { mode: "copy", from: { place: home, path: "/files/shared/plan.txt" }, to: { place: tripbot, folder: "/files/bot/../shared" } }
  ];
  for (const body of climbing) assert.deepEqual(said(await f.transfer(body)), [400, "files_path_outside"], `${body.from.path} → ${body.to.folder}`);

  // Another home's private file, and links to it that a bot's commands could make in the bot's own files (the app's
  // sandbox lets a bot make links): the link itself, a folder that is a link, and a link inside a folder that's copied.
  const away = await f.home("Away", [f.ben]);
  const secret = await f.put(f.store.homePlace(away), "/files/shared/secret.txt", "another home's secret");
  const botFile = await f.put(f.places.bot(f.tripbot), "/files/bot/notes.txt", "notes");
  const botRoot = path.dirname(botFile);
  await fs.symlink(secret, path.join(botRoot, "secret.txt"));
  await fs.symlink(path.dirname(secret), path.join(botRoot, "Away"));
  await fs.mkdir(path.join(botRoot, "Bundle"));
  await fs.writeFile(path.join(botRoot, "Bundle", "mine.txt"), "mine");
  await fs.symlink(secret, path.join(botRoot, "Bundle", "secret.txt"));

  const linked = await f.transfer({ mode: "copy", from: { place: tripbot, path: "/files/bot/secret.txt" }, to: { place: home, folder: "/files/shared" } });
  assert.deepEqual(said(linked), [404, "files_file_gone"], "a link is no file of the place");
  const through = await f.transfer({ mode: "copy", from: { place: tripbot, path: "/files/bot/Away/secret.txt" }, to: { place: home, folder: "/files/shared" } });
  assert.deepEqual(said(through), [400, "files_path_outside"], "a folder that's a link leads outside the place");
  const moved = await f.transfer({ mode: "move", from: { place: tripbot, path: "/files/bot/Away" }, to: { place: home, folder: "/files/shared" } });
  assert.deepEqual(said(moved), [404, "files_file_gone"], "a link to a folder isn't moved either");
  const bundle = await f.transfer({ mode: "copy", from: { place: tripbot, path: "/files/bot/Bundle" }, to: { place: home, folder: "/files/shared" } });
  assert.deepEqual([bundle.status, bundle.body], [200, { path: "/files/shared/Bundle" }]);
  assert.equal(await f.read(f.places.home, "/files/shared/Bundle/mine.txt"), "mine");
  assert.equal(await f.read(f.places.home, "/files/shared/Bundle/secret.txt"), null, "a link inside a copied folder is left out");
  assert.equal(await f.read(f.places.home, "/files/shared/secret.txt"), null);
  assert.equal(await fs.readFile(secret, "utf8"), "another home's secret", "the other home's file is untouched");
});

test("moving a folder of pages sends the same statements at 2 pages and at 40, and each page's versions follow it", async (context) => {
  const movedFolder = async (count) => {
    const f = await transferHome(context);
    for (let index = 0; index < count; index += 1) {
      await f.pages.save({ place: f.places.bot(f.tripbot), title: `Page ${index}`, slug: `page-${index}`, content: `<h1>Page ${index}</h1>` });
    }
    const { answer: moved, queries: statements } = await queriesAndAnswer(f.knex,
      () => f.transfer({ mode: "move", from: { place: { kind: "bot", botId: f.tripbot }, path: "/files/bot/Pages" }, to: { place: { kind: "bot", botId: f.chef }, folder: "/files/bot" } }));
    assert.deepEqual(moved.body, { path: "/files/bot/Pages" });
    const rows = await f.knex("page_versions").whereIn("bot_id", [f.tripbot, f.chef]).orderBy("id").select("bot_id", "path");
    assert.deepEqual(rows.map((row) => [String(row.bot_id), row.path]), Array.from({ length: count }, (_, index) => [f.chef, `/files/bot/Pages/page-${index}.html`]), "every page is Chef's now, at its new path");
    return statements;
  };
  assert.equal(await movedFolder(40), await movedFolder(2), "a page more is no statement more");
});

// Each page a copy brings is given a key of its own (pages.copied). Asked a page at a time, that read where the home keeps
// its files twice for each page and sent the whole home's files on once for each, so copying a Pages folder cost what
// the pages times the home's files cost.
test("copying a folder of pages asks where the home keeps its files, and sends them on, as often for 2 pages as for 40, and each copy has a key of its own", async (context) => {
  const copiedFolder = async (count) => {
    const f = await transferHome(context);
    const saved = [];
    for (let index = 0; index < count; index += 1) {
      saved.push(await f.pages.save({ place: f.places.bot(f.tripbot), title: `Page ${index}`, slug: `page-${index}`, content: `<h1>Page ${index}</h1>` }));
    }
    await f.put(f.places.bot(f.tripbot), "/files/bot/Pages/notes.txt", "not a page");
    const keys = await Promise.all(saved.map(async (page) => pageKeyOf(readPage(await f.read(f.places.bot(f.tripbot), page.path)))));
    Object.assign(f.asked, { storage: 0, settled: 0 });
    const copied = await f.transfer({ mode: "copy", from: { place: { kind: "bot", botId: f.tripbot }, path: "/files/bot/Pages" }, to: { place: { kind: "bot", botId: f.chef }, folder: "/files/bot" } });
    assert.deepEqual(copied.body, { path: "/files/bot/Pages" });
    const asked = { ...f.asked };
    const copyKeys = await Promise.all(saved.map(async (page) => pageKeyOf(readPage(await f.read(f.places.bot(f.chef), page.path)))));
    assert.ok(copyKeys.every((key, index) => key && key !== keys[index]), "every copy has a key of its own");
    assert.equal(await f.read(f.places.bot(f.chef), "/files/bot/Pages/notes.txt"), "not a page");
    return asked;
  };
  assert.deepEqual(await copiedFolder(40), await copiedFolder(2), "a page more asks nothing more");
});

test("a moved page keeps its versions and link, a copied page is a page of its own, and pictures wait for a check", async (context) => {
  const f = await transferHome(context);
  const saved = await f.pages.save({ place: f.places.bot(f.tripbot), title: "Party", slug: "party", content: "<h1>Party</h1><p>Saturday.</p>" });
  const versions = () => f.knex("page_versions").whereIn("bot_id", [f.tripbot, f.chef]).orderBy("id").select("bot_id", "path", "page_key");
  const [first] = await versions();
  assert.deepEqual([String(first.bot_id), first.path], [f.tripbot, saved.path]);

  // Moved into Chef's pages, the page is Chef's, with its versions and its key.
  await f.put(f.places.bot(f.chef), "/files/bot/Pages/.keep", "");
  const moved = await f.transfer({
    mode: "move",
    from: { place: { kind: "bot", botId: f.tripbot }, path: saved.path },
    to: { place: { kind: "bot", botId: f.chef }, folder: "/files/bot/Pages" }
  });
  assert.deepEqual(moved.body, { path: "/files/bot/Pages/party.html" });
  assert.deepEqual((await versions()).map((row) => [String(row.bot_id), row.path, row.page_key]), [[f.chef, "/files/bot/Pages/party.html", first.page_key]]);
  const keyAt = async (place, at) => pageKeyOf(readPage(await f.read(place, at)));
  assert.equal(await keyAt(f.places.bot(f.chef), "/files/bot/Pages/party.html"), first.page_key);

  // Copied into the home's pages, it's a new page: a key of its own, and no versions copied.
  const copied = await f.transfer({
    mode: "copy",
    from: { place: { kind: "bot", botId: f.chef }, path: "/files/bot/Pages/party.html" },
    to: { place: { kind: "home" }, folder: "/files/shared" }
  });
  assert.equal(copied.status, 200);
  await f.put(f.places.home, "/files/shared/Pages/.keep", "");
  const intoPages = await f.transfer({ mode: "copy", from: { place: { kind: "home" }, path: "/files/shared/party.html" }, to: { place: { kind: "home" }, folder: "/files/shared/Pages" } });
  assert.deepEqual(intoPages.body, { path: "/files/shared/Pages/party.html" });
  const copyKey = await keyAt(f.places.home, "/files/shared/Pages/party.html");
  assert.ok(copyKey && copyKey !== first.page_key, "the copy has a key of its own");
  assert.equal(await keyAt(f.places.chat(f.family.id), "/files/shared/party.html"), first.page_key, "a copy outside Pages isn't a page, and is left as it is");
  assert.equal((await versions()).length, 1, "no versions were copied");

  // A picture copied, or moved inside a folder, waits for the copy's check where it arrived, by whoever moved it.
  await f.put(f.places.home, "/files/shared/cat.png", PICTURE);
  await f.put(f.places.home, "/files/shared/Album/dog.png", PICTURE);
  await f.put(f.places.home, "/files/shared/Album/list.txt", "not a picture");
  const family = { kind: "chat", chatId: f.family.id };
  assert.equal((await f.transfer({ mode: "copy", from: { place: { kind: "home" }, path: "/files/shared/cat.png" }, to: { place: family, folder: "/files/chat" } })).status, 200);
  assert.equal((await f.transfer({ mode: "move", from: { place: { kind: "home" }, path: "/files/shared/Album" }, to: { place: family, folder: "/files/chat" } })).status, 200);
  const queued = await f.knex("media_checks").where({ workspace_id: f.homeId }).orderBy("path").select("origin", "path", "user_id", "conversation_id");
  assert.deepEqual(queued.map((row) => [row.origin, row.path, String(row.user_id), String(row.conversation_id)]), [
    ["saved_file", "/files/chat/Album/dog.png", f.anna, f.family.id],
    ["saved_file", "/files/chat/cat.png", f.anna, f.family.id]
  ]);
});

test("the places a person can open list their newest 30 chats, in the same few statements at 7 chats and at 300, and a search finds an older one", async (context) => {
  const f = await transferHome(context);
  const answer = async (userId = f.anna, query = {}) => (await f.call("GET", "/places", { homeId: f.homeId, userId, query })).body;
  const places = async (userId = f.anna, query = {}) => (await answer(userId, query)).places;
  // Ben's chat with Anna, a chat of Anna's with Tripbot, a public room Anna isn't in, an archived one, Ben's private
  // room, and an archived bot.
  const [low, high] = [f.anna, f.ben].sort((a, b) => Number(a) - Number(b));
  const [pair] = await f.knex("conversations").insert({ workspace_id: f.homeId, kind: "private", direct_user_id: low, direct_person_id: high, made_by: f.anna }).returning("id");
  await f.knex("chat_people").insert([f.anna, f.ben].map((userId) => ({ conversation_id: pair.id, workspace_id: f.homeId, user_id: userId })));
  const withBot = await seedChat(f.knex, { homeId: f.homeId, direct: { userId: f.anna, botId: f.tripbot } });
  const lobby = await seedChat(f.knex, { homeId: f.homeId, kind: "public", title: "Lobby", people: [f.ben] });
  const old = await seedChat(f.knex, { homeId: f.homeId, kind: "public", title: "Old", people: [f.anna] });
  await f.knex("conversations").where({ id: old.id }).update({ archived_at: f.knex.fn.now() });
  const bens = await seedChat(f.knex, { homeId: f.homeId, kind: "private", title: "Ben's", people: [f.ben] });
  await f.bot(f.homeId, "Retired", { archived_at: f.knex.fn.now() });
  await f.knex("bots").where({ id: f.chef }).update({ is_main: true });
  const benName = (await f.records.chats.names([f.ben], memberOptions({ userId: f.anna, homeId: f.homeId }))).get(f.ben);

  const seen = await places();
  assert.deepEqual(seen.filter((place) => place.kind !== "chat"), [
    { kind: "home", label: "Home files" },
    { kind: "bot", botId: f.tripbot, name: "Tripbot", color: "#1E86FC", shape: seen[1].shape, main: false },
    { kind: "bot", botId: f.chef, name: "Chef", color: "#1E86FC", shape: seen[2].shape, main: true }
  ], "the home and its bots that aren't archived, the main bot marked");
  const chats = (list) => list.filter((place) => place.kind === "chat").map(({ chatId, title, private: closed, direct, archived }) => [chatId, title, closed, direct, archived]);
  assert.deepEqual(chats(seen), [
    [old.id, "Old", false, null, true],
    [lobby.id, "Lobby", false, null, false],
    [withBot.id, "Tripbot", true, "bot", false],
    [String(pair.id), benName, true, "person", false],
    [f.duo.id, "Duo", true, null, false],
    [f.plans.id, "Plans", true, null, false],
    [f.family.id, "Family", false, null, false]
  ], "every chat Anna can open, newest first, as she sees it; never Ben's own room");
  assert.deepEqual(chats(await places(f.ben)).map(([chatId]) => chatId), [bens.id, old.id, lobby.id, String(pair.id), f.duo.id, f.family.id],
    "Ben's own room, and never Anna's private ones");

  const small = await queriesDuring(f.knex, () => places());
  const searchedSmall = await queriesDuring(f.knex, () => places(f.anna, { q: "family" }));
  const rooms = Array.from({ length: 300 }, (_, index) => ({ workspace_id: f.homeId, kind: "public", title: `Room ${index}`, made_by: f.anna }));
  const made = await f.knex("conversations").insert(rooms).returning("id");
  await f.knex("chat_people").insert(made.slice(0, 150).map((row) => ({ conversation_id: row.id, workspace_id: f.homeId, user_id: f.anna })));
  // And, newest, Anna's chat with Carla, so the newest chats name a person as the first list did.
  const [, , third] = await f.knex("users").orderBy("id").limit(3).pluck("id");
  assert.ok(third, "the test database needs three users");
  const carla = String(third);
  const [low3, high3] = [f.anna, carla].sort((a, b) => Number(a) - Number(b));
  const [withCarla] = await f.knex("conversations").insert({ workspace_id: f.homeId, kind: "private", direct_user_id: low3, direct_person_id: high3, made_by: f.anna }).returning("id");
  await f.knex("chat_people").insert([f.anna, carla].map((userId) => ({ conversation_id: withCarla.id, workspace_id: f.homeId, user_id: userId })));
  const carlaName = (await f.records.chats.names([carla], memberOptions({ userId: f.anna, homeId: f.homeId }))).get(carla);
  const { answer: large, queries: counted } = await queriesAndAnswer(f.knex, () => places());
  assert.equal((await answer()).more, true, "it says there are more to search for");
  assert.deepEqual(chats(large).map(([, title]) => title), [carlaName, ...Array.from({ length: 29 }, (_, index) => `Room ${299 - index}`)], "the newest 30 chats she can open");
  assert.equal(counted, small, "the same statements at 300 more chats");
  // A search, on the server, finds what the newest 30 leave out: by a room's title, a direct chat's bot or person, in any case.
  assert.deepEqual(chats(await places(f.anna, { q: "family" })), [[f.family.id, "Family", false, null, false]]);
  assert.deepEqual(chats(await places(f.anna, { q: "TRIP" })).map(([chatId]) => chatId), [withBot.id]);
  assert.deepEqual(chats(await places(f.anna, { q: benName.toUpperCase() })).map(([chatId]) => chatId), [String(pair.id)]);
  assert.deepEqual(chats(await places(f.anna, { q: "Ben's" })), [], "never a room she can't open");
  assert.equal((await answer(f.anna, { q: "family" })).more, false);
  const searched = await queriesDuring(f.knex, () => places(f.anna, { q: "family" }));
  assert.equal(searched, searchedSmall, "a search takes the same statements at 300 more chats");
});

test("the places list the chat the Files page's address names, past their newest 30, only when the person can open it", async (context) => {
  const f = await transferHome(context);
  const answer = async (userId, query = {}) => (await f.call("GET", "/places", { homeId: f.homeId, userId, query })).body;
  const chats = (list) => list.places.filter((place) => place.kind === "chat").map(({ chatId, title }) => [chatId, title]);
  const bens = await seedChat(f.knex, { homeId: f.homeId, kind: "private", title: "Ben's", people: [f.ben] });
  const rooms = Array.from({ length: 40 }, (_, index) => ({ workspace_id: f.homeId, kind: "public", title: `Room ${index}`, made_by: f.anna }));
  await f.knex("conversations").insert(rooms);
  const newest = Array.from({ length: 30 }, (_, index) => `Room ${39 - index}`);

  assert.deepEqual(chats(await answer(f.anna)).map(([, title]) => title), newest, "Family is older than the newest 30");
  const named = await answer(f.anna, { chat: f.family.id });
  assert.deepEqual(chats(named).map(([, title]) => title), [...newest, "Family"], "the chat the address names, after the newest");
  assert.equal(named.more, true);
  assert.deepEqual(chats(await answer(f.anna, { chat: bens.id })).map(([, title]) => title), newest, "never a private room she isn't in");
  const listed = await f.knex("conversations").where({ workspace_id: f.homeId, title: "Room 39" }).first("id");
  assert.deepEqual(chats(await answer(f.anna, { chat: String(listed.id) })).map(([, title]) => title), newest, "a chat among the newest, listed once");
});

/** The rows the reads of chats (conversations) `work` sends answer, all told. */
async function chatRowsDuring(knex, work) {
  let rows = 0;
  const answered = (response, query) => {
    if (/from "conversations"/u.test(String(query?.sql || "")) && /^\s*select/iu.test(String(query?.sql || ""))) rows += Array.isArray(response) ? response.length : 0;
  };
  knex.on("query-response", answered);
  try {
    await work();
  } finally {
    knex.removeListener("query-response", answered);
  }
  return rows;
}

test("a transfer card's room is found by its name in the same statements among 3 chats and among 300 older ones, reading only the chats so named", async (context) => {
  const f = await transferHome(context);
  const call = memberOptions({ userId: f.anna, homeId: f.homeId });
  const transfer = createFileTransfer({ files: { store: f.store, pages: f.pages, media: null }, records: f.records });
  const { answer: foundAmongFew, queries: few } = await queriesAndAnswer(f.knex, () => transfer.chatNamed("family", { userId: f.anna }, call));
  assert.equal(foundAmongFew, f.family.id);
  const rooms = Array.from({ length: 300 }, (_, index) => ({ workspace_id: f.homeId, kind: "public", title: `Room ${index}`, made_by: f.anna }));
  await f.knex("conversations").insert(rooms);
  const { answer: foundAmongMany, queries: many } = await queriesAndAnswer(f.knex, () => transfer.chatNamed("Family", { userId: f.anna }, call));
  assert.equal(foundAmongMany, f.family.id, "the oldest chat, past any first page");
  assert.equal(many, few);
  assert.equal(await chatRowsDuring(f.knex, () => transfer.chatNamed("Family", { userId: f.anna }, call)), 1, "the one chat so named, not every chat she can open");
  await assert.rejects(transfer.chatNamed("Room", { userId: f.anna }, call), { code: "files_place_not_found" }, "only a whole name finds a room");
});

// A chat between two people is named by the other person, as the person sees it: their own name never matches every chat
// of theirs, so a room called like them is found however many newer chats with people they have.
test("a transfer card's room named like the person is found behind 3 and behind 25 newer chats of theirs with other people", async (context) => {
  const f = await transferHome(context);
  const call = memberOptions({ userId: f.anna, homeId: f.homeId });
  const transfer = createFileTransfer({ files: { store: f.store, pages: f.pages, media: null }, records: f.records });
  const anna = await f.knex("users").where({ id: f.anna }).first("display_name", "email");
  const name = anna.display_name || anna.email.split("@")[0];
  const room = await seedChat(f.knex, { homeId: f.homeId, kind: "public", title: name, people: [f.anna] });
  const others = [];
  // Before the home goes (newest first): their chats and places in it, then them.
  f.cleanup.after(async () => {
    await f.knex("conversations").whereIn("direct_person_id", others).del();
    await f.knex("workspace_memberships").whereIn("user_id", others).del();
    await f.knex("users").whereIn("id", others).del();
  });
  /** Chats of Anna's with `count` more people of the home, each newer than the room. */
  const chatsWithPeople = async (count) => {
    for (let index = 0; index < count; index += 1) {
      const at = others.length;
      const [user] = await newPeople({ knex: f.knex }, [`Person ${at}`]);
      others.push(user);
      await f.knex("workspace_memberships").insert({ workspace_id: f.homeId, user_id: user, role_sid: "member", status: "active" });
      const [chat] = await f.knex("conversations").insert({ workspace_id: f.homeId, kind: "private", made_by: f.anna, direct_user_id: f.anna, direct_person_id: user }).returning("id");
      await f.knex("chat_people").insert([f.anna, user].map((userId) => ({ conversation_id: chat.id, workspace_id: f.homeId, user_id: userId })));
    }
  };
  await chatsWithPeople(3);
  assert.equal(await transfer.chatNamed(name, { userId: f.anna }, call), room.id, "behind 3");
  await chatsWithPeople(22);
  assert.equal(await transfer.chatNamed(name, { userId: f.anna }, call), room.id, "behind 25");
  assert.equal(await chatRowsDuring(f.knex, () => transfer.chatNamed(name, { userId: f.anna }, call)), 1, "only the room so named is read");
  assert.equal(await transfer.chatNamed("Person 7", { userId: f.anna }, call), (await f.knex("conversations").where({ workspace_id: f.homeId, direct_person_id: others[7] }).first("id")).id.toString(), "a chat with a person by their name");
});

// Copy to… and Move to… change a chat's files only for one of its people (D-74 amended 2026-12-23), as uploading and
// moving inside it do: Ben, who can open the public room Family but has left it, copies out of it, and nothing else.
test("someone who reads a public room without joining it copies out of it, but copies or moves nothing into it, nor moves out of it", async (context) => {
  const f = await transferHome(context);
  await f.knex("chat_people").where({ conversation_id: f.family.id, user_id: f.ben }).del();
  await f.put(f.places.chat(f.family.id), "/files/chat/menu.txt", "Menu");
  await f.put(f.places.home, "/files/shared/plan.txt", "Plan");
  const home = { kind: "home" };
  const family = { kind: "chat", chatId: f.family.id };
  const tries = [
    ["copy", { place: home, path: "/files/shared/plan.txt" }, { place: family, folder: "/files/chat" }],
    ["move", { place: home, path: "/files/shared/plan.txt" }, { place: family, folder: "/files/chat" }],
    ["move", { place: family, path: "/files/chat/menu.txt" }, { place: home, folder: "/files/shared" }]
  ];
  for (const [mode, from, to] of tries) {
    assert.deepEqual(said(await f.transfer({ mode, from, to }, f.ben)), [403, "bots_chat_join_first"], `${mode} ${from.path} → ${to.folder}`);
  }
  const inFamily = f.places.chat(f.family.id);
  assert.deepEqual(
    [await f.read(inFamily, "/files/chat/plan.txt"), await f.read(inFamily, "/files/chat/menu.txt"), await f.read(f.places.home, "/files/shared/plan.txt"), await f.read(f.places.home, "/files/shared/menu.txt")],
    [null, "Menu", "Plan", null],
    "nothing went in or out"
  );
  const out = await f.transfer({ mode: "copy", from: { place: family, path: "/files/chat/menu.txt" }, to: { place: home, folder: "/files/shared" } }, f.ben);
  assert.deepEqual({ status: out.status, body: out.body }, { status: 200, body: { path: "/files/shared/menu.txt" } });
  assert.equal(await f.read(f.places.home, "/files/shared/menu.txt"), "Menu");
});
