import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { text } from "node:stream/consumers";
import test, { after } from "node:test";
import { registerRoutes } from "../../packages/files/src/server/registerRoutes.js";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// One connection pool for the file, closed after every test's own cleanup has run.
const knex = await connectTestDatabase();
after(() => knex.destroy());

// The files routes (R6, D13) as a person's request reaches them, on the bots' records: a route's place is a chat the
// caller can open, with a bot in that chat, a bot of the home, or the home's own folder. A chat they can't open, a bot
// not in that chat, another home's chat or bot, and an id that isn't one are the same 404, so none says which it is.
// What a person does there is their own doing, so a private chat's wider folders take it.

const NOT_HERE = Object.freeze({ error: "That chat or bot isn't here.", code: "files_place_not_found" });

/** Two people of the test database, and how to make homes for them and bots there; `made` lists the homes made. */
async function homes(knex) {
  const [anna, ben] = (await knex("users").orderBy("id").limit(2).pluck("id")).map(String);
  assert.ok(ben, "the test database needs two users");
  const made = [];
  async function home(name, people) {
    const [row] = await knex("workspaces").insert({ slug: `${name}-${randomBytes(5).toString("hex")}`, name, owner_user_id: people[0], is_personal: false }).returning("id");
    const homeId = String(row.id);
    made.push(homeId);
    await knex("workspace_memberships").insert(people.map((id, index) => ({ workspace_id: homeId, user_id: id, role_sid: index ? "member" : "owner", status: "active" })));
    return homeId;
  }
  const bot = async (homeId, name) => String((await knex("bots").insert({ workspace_id: homeId, made_by: anna, name, color: "#1E86FC" }).returning("id"))[0].id);
  return { anna, ben, home, bot, made };
}

/** The files routes as FilesFeature registers them, on `records`, called as `userId` in home `homeId`. */
function filesRoutes({ store, records }) {
  const moved = [];
  const routes = registeredRoutes((http) => registerRoutes(http, { files: { store, apps: null, storage: null, pages: { pathChanged: async (change) => moved.push(change) } }, records, uploads: null }));
  const requestOf = ({ homeId, userId, query = {}, body = undefined, headers = {} }) =>
    ({ params: { workspaceSlug: `home-${homeId}` }, query, body, headers, workspace: { id: homeId }, user: { id: userId }, callOptions: async () => memberOptions({ userId, homeId }) });
  async function call(method, route, asked) {
    const { status, body: answered } = await callRoute(routes.get(`${method} /api/w/:workspaceSlug/files${route}`).handler, requestOf(asked), { status: 200 });
    return { status, body: answered };
  }
  /** A file as a browser opens it (GET /content), with the request's `headers`: the answer's status, headers and body. */
  async function opened(asked) {
    const answer = { status: 200, headers: {} };
    const reply = {
      code(status) {
        answer.status = status;
        return reply;
      },
      header(name, value) {
        answer.headers[name.toLowerCase()] = value;
        return reply;
      },
      send(sent) {
        answer.body = sent;
        return reply;
      }
    };
    await routes.get("GET /api/w/:workspaceSlug/files/content").handler(requestOf(asked), reply);
    return answer;
  }
  return { call, opened, moved };
}

/**
 * A test's homes (homes()) on the test database, its chats' records, and the files routes on a file store of its own
 * (`volume`, named from `prefix`): the homes, the records and the folder go when it ends.
 */
async function setup(context, prefix) {
  const people = await homes(knex);
  context.after(async () => {
    await knex("workspaces").whereIn("id", people.made).del();
  });
  const { records } = await startChatRecords(knex, context);
  const store = fileStoreIn(await tempFolder(context, prefix));
  return { knex, ...people, store, ...filesRoutes({ store, records }) };
}

test("the files routes open a chat the caller can, a bot only in its chat, and nothing of another home", async (context) => {
  const { knex, anna, ben, home, bot, store, call, moved } = await setup(context, "mercbot-files-routes-");

  const homeId = await home("Rossi", [anna, ben]);
  const [tripbot, chef] = [await bot(homeId, "Tripbot"), await bot(homeId, "Chef")];
  const family = await seedChat(knex, { homeId, kind: "public", title: "Family", people: [anna, ben], bots: [tripbot, chef] });
  // Anna's private chat with Tripbot, which Ben can't open, and Chef isn't in.
  const plans = await seedChat(knex, { homeId, kind: "private", title: "Plans", people: [anna], bots: [tripbot] });
  // Another home, where Anna has her own chat with its bot.
  const awayId = await home("Away", [anna]);
  const awayBot = await bot(awayId, "Away");
  const away = await seedChat(knex, { homeId: awayId, kind: "public", people: [anna], bots: [awayBot] });
  const secret = await store.resolve(store.placeFor({ homeId, chatId: plans.id, chatKind: "private" }), "/files/chat/plan.txt");
  await fs.mkdir(path.dirname(secret), { recursive: true });
  await fs.writeFile(secret, "Rome in May");

  const listing = (userId, query, folder = "/files/shared") => call("GET", "", { homeId, userId, query: { ...query, folder } });
  // What each may open lists its own folders, and no other: the chat's, the bot's and the home's, by the listing of each.
  const reaches = async (userId, query) => {
    const answers = await Promise.all(["/files/chat", "/files/bot", "/files/shared"].map((folder) => listing(userId, query, folder)));
    return ["chat", "bot", "shared"].filter((_, index) => answers[index].status === 200);
  };
  const opened = await Promise.all([
    reaches(anna, { chat: plans.id, bot: tripbot }), reaches(anna, { chat: plans.id }), reaches(ben, { chat: family.id, bot: chef }),
    reaches(ben, { bot: tripbot }), reaches(ben, {})
  ]);
  assert.deepEqual(opened, [["chat", "bot", "shared"], ["chat", "shared"], ["chat", "bot", "shared"], ["bot", "shared"], ["shared"]]);
  const content = await call("GET", "/content", { homeId, userId: anna, query: { chat: plans.id, path: "/files/chat/plan.txt" } });
  assert.deepEqual([content.status, await text(content.body)], [200, "Rome in May"]);

  // Every other place is the same 404, whoever asks and whatever for.
  const refused = [
    [ben, { chat: plans.id }, "a private chat Ben isn't in"],
    [ben, { chat: plans.id, bot: tripbot }, "nor with its bot"],
    [anna, { chat: plans.id, bot: chef }, "a bot not in the chat"],
    [anna, { chat: away.id }, "another home's chat, though Anna is in it"],
    [anna, { chat: away.id, bot: awayBot }, "nor with its bot"],
    [anna, { bot: awayBot }, "another home's bot"],
    [anna, { chat: "x" }, "a chat id that isn't one"],
    [anna, { chat: plans.id, bot: "1e3" }, "a bot id that isn't one"]
  ];
  const answers = await Promise.all(refused.map(([userId, query]) => listing(userId, query)));
  const said = (answer) => ({ error: answer.body?.error, code: answer.body?.code });
  assert.deepEqual(answers.map((answer, index) => [refused[index][2], answer.status, said(answer)]), refused.map(([, , why]) => [why, 404, NOT_HERE]));
  // Nor does a file of the chat show, or move, for someone who can't open it.
  const peek = await call("GET", "/content", { homeId, userId: ben, query: { chat: plans.id, path: "/files/chat/plan.txt" } });
  assert.deepEqual([peek.status, said(peek)], [404, NOT_HERE]);
  const taken = await call("POST", "/move", { homeId, userId: ben, query: { chat: plans.id, bot: tripbot }, body: { from: "/files/chat/plan.txt", to: "/files/shared/plan.txt" } });
  assert.deepEqual([taken.status, said(taken)], [404, NOT_HERE]);
  assert.equal(await fs.readFile(secret, "utf8"), "Rome in May");

  // What Anna does in her private chat is her own doing: it takes the bot's and the home's folders (D13).
  const shared = await call("POST", "/move", { homeId, userId: anna, query: { chat: plans.id, bot: tripbot }, body: { from: "/files/chat/plan.txt", to: "/files/bot/Trips/plan.txt" } });
  assert.deepEqual([shared.status, shared.body], [200, { path: "/files/bot/Trips/plan.txt" }]);
  assert.deepEqual(moved, [{ homeId, botId: tripbot, toBotId: tripbot, from: "/files/chat/plan.txt", to: "/files/bot/Trips/plan.txt" }]);
  assert.equal((await call("POST", "/folder", { homeId, userId: anna, query: { chat: plans.id }, body: { path: "/files/shared/Trips" } })).status, 200);
  const foldersIn = async (folder) => (await listing(ben, { chat: family.id, bot: tripbot }, folder)).body.entries.filter((entry) => entry.folder).map((entry) => entry.path);
  assert.deepEqual([await foldersIn("/files/bot"), await foldersIn("/files/shared")], [["/files/bot/Trips"], ["/files/shared/Trips"]], "and everyone in the home sees it there");
});

test("an archived chat's files can still be read and downloaded, and nothing is written to them", async (context) => {
  const { knex, anna, home, bot, store, call, moved } = await setup(context, "mercbot-files-archived-");

  const homeId = await home("Bianchi", [anna]);
  const tripbot = await bot(homeId, "Tripbot");
  const trips = await seedChat(knex, { homeId, kind: "public", title: "Trips", people: [anna], bots: [tripbot] });
  const kept = await store.resolve(store.placeFor({ homeId, chatId: trips.id, chatKind: "public" }), "/files/chat/plan.md");
  await fs.mkdir(path.dirname(kept), { recursive: true });
  await fs.writeFile(kept, "- [ ] Rome in May");
  await knex("conversations").where({ id: trips.id }).update({ archived_at: knex.fn.now(), archived_by: anna });

  const asked = (method, route, query, body) => call(method, route, { homeId, userId: anna, query, body });
  const chat = { chat: trips.id };
  const withBot = { chat: trips.id, bot: tripbot };
  const read = await Promise.all([
    asked("GET", "/content", { ...chat, path: "/files/chat/plan.md" }),
    asked("GET", "/content", { ...chat, path: "/files/chat/plan.md", download: "1" }),
    asked("GET", "", { ...withBot, folder: "/files/bot" })
  ]);
  assert.deepEqual(read.map((answer) => answer.status), [200, 200, 200]);
  assert.equal(await text(read[1].body), "- [ ] Rome in May");
  read[0].body.destroy();

  const writes = [
    ["POST", "/upload", { ...chat, folder: "/files/chat" }, undefined, "an upload"],
    ["POST", "/move", withBot, { from: "/files/chat/plan.md", to: "/files/bot/plan.md" }, "a move"],
    ["POST", "/folder", chat, { path: "/files/chat/Rome" }, "a new folder"],
    ["DELETE", "", { ...chat, path: "/files/chat/plan.md" }, undefined, "a delete"],
    ["POST", "/check", chat, { path: "/files/chat/plan.md", line: 0, checked: true }, "a ticked checklist item"]
  ];
  const answers = [];
  for (const [method, route, query, body] of writes) answers.push(await asked(method, route, query, body));
  assert.deepEqual(answers.map((answer, index) => [writes[index][4], answer.status, answer.body?.code, answer.body?.error]), writes.map((write) => [
    write[4], 409, "bots_chat_archived", "This chat is archived. Unarchive it to continue."
  ]));
  assert.equal(await fs.readFile(kept, "utf8"), "- [ ] Rome in May", "the file is where it was, as it was");
  assert.deepEqual(await fs.readdir(path.dirname(kept)), ["plan.md"]);
  assert.deepEqual(moved, []);
});

test("a file is checked anew each time it's opened, and answered \"not modified\" until it changes", async (context) => {
  const { knex, anna, home, bot, store, opened } = await setup(context, "mercbot-files-validator-");
  const homeId = await home("Rossi", [anna]);
  const plans = await seedChat(knex, { homeId, kind: "private", title: "Plans", people: [anna], bots: [await bot(homeId, "Tripbot")] });
  const file = await store.resolve(store.placeFor({ homeId, chatId: plans.id, chatKind: "private" }), "/files/chat/plan.txt");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, "Rome in May");
  const open = (headers) => opened({ homeId, userId: anna, query: { chat: plans.id, path: "/files/chat/plan.txt" }, headers });

  const first = await open({});
  assert.equal(first.status, 200);
  assert.equal(first.headers["cache-control"], "private, no-cache");
  assert.match(first.headers.etag ?? "", /^W\/"[\w-]+"$/u);
  assert.equal(await text(first.body), "Rome in May");
  const same = await open({ "if-none-match": first.headers.etag });
  assert.deepEqual([same.status, same.body, same.headers.etag], [304, undefined, first.headers.etag]);
  // Changed later, to the same length.
  await fs.writeFile(file, "Oslo in May");
  const later = new Date(Date.now() + 2000);
  await fs.utimes(file, later, later);
  const changed = await open({ "if-none-match": first.headers.etag });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.etag, first.headers.etag);
  assert.equal(await text(changed.body), "Oslo in May");
});

test("ticking a checklist item that has changed since the page was read is refused, saying to reload the page", async (context) => {
  const { knex, anna, home, bot, store, call } = await setup(context, "mercbot-files-checklist-");

  const homeId = await home("Verdi", [anna]);
  const tripbot = await bot(homeId, "Tripbot");
  const trips = await seedChat(knex, { homeId, kind: "public", title: "Trips", people: [anna], bots: [tripbot] });
  const kept = await store.resolve(store.placeFor({ homeId, chatId: trips.id, chatKind: "public" }), "/files/chat/plan.md");
  await fs.mkdir(path.dirname(kept), { recursive: true });
  // The page was read with a checklist item on its second line; the bot has since made that line a heading.
  await fs.writeFile(kept, "- [ ] Rome in May\n## Later");

  const ticked = await call("POST", "/check", { homeId, userId: anna, query: { chat: trips.id }, body: { path: "/files/chat/plan.md", line: 1, checked: true } });
  assert.deepEqual([ticked.status, ticked.body.error, ticked.body.code], [
    409, "That checklist item has changed. Reload the page to see it as it is now.", "files_checklist_item_changed"
  ]);
  assert.equal(await fs.readFile(kept, "utf8"), "- [ ] Rome in May\n## Later", "the page is as it was");
});
