import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import test, { after } from "node:test";
import { registerRoutes } from "../../packages/files/src/server/registerRoutes.js";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { xlsxParts, zipOf } from "../support/zipArchive.mjs";

// People's uploads in chats with other people (D-114, amending D-90 for chats): a file a person attaches in a chat goes
// in Uploads in the chat's own folder (/files/chat/Uploads), whoever else and whichever bots are in it, a chat of people
// alone included, and everyone who can open the chat finds it there. A copy that checks pictures and videos checks each
// one first, as the person's upload in that chat (D-90): one it blocks or can't check is refused and nothing is kept, and
// a file that isn't a picture or video isn't sent to it. Someone who can't open a private chat reaches its files by no
// files route: listing, folders, the viewer's preview, the file, its download, uploading, moving, a new folder, ticking
// a checklist or deleting, each the same 404 (the computer routes' 404 is chatComputers.integration.test.js's). Through the
// files routes as a person's request reaches them, on the bots' records, with a stand-in for the multipart reader and
// for the copy's checker.

const knex = await connectTestDatabase();
after(() => knex.destroy());

const NOT_HERE = Object.freeze({ status: 404, code: "files_place_not_found" });
// A picture's first bytes (a PNG's signature), and a text file's.
const PICTURE = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(600, 1)]);
const NOTE = Buffer.from("Bring the oak samples.\n- [ ] call the joiner\n");

/** A home with Anna (owner), Ben and Carla, and its bot Chef; the home is removed after the test. */
async function rossiHome(context) {
  const [anna, ben, carla] = (await knex("users").orderBy("id").limit(3).pluck("id")).map(String);
  assert.ok(carla, "the test database needs three users");
  const [row] = await knex("workspaces").insert({ slug: `uploads-${randomBytes(5).toString("hex")}`, name: "Rossi", owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = String(row.id);
  context.after(() => knex("workspaces").where({ id: homeId }).del());
  await knex("workspace_memberships").insert([anna, ben, carla].map((id, index) => ({ workspace_id: homeId, user_id: id, role_sid: index ? "member" : "owner", status: "active" })));
  const chef = String((await knex("bots").insert({ workspace_id: homeId, made_by: anna, name: "Chef", color: "#1E86FC" }).returning("id"))[0].id);
  return { homeId, anna, ben, carla, chef };
}

/**
 * The files routes as FilesFeature registers them, with a checker that answers `verdict` and keeps what it was asked
 * (`checked`), and a multipart reader that reads the request's `upload` ({ name, type, bytes }).
 */
async function filesRoutes(context) {
  const { records } = await startChatRecords(knex, context);
  const store = fileStoreIn(await tempFolder(context, "mercbot-chat-uploads-"));
  const checked = [];
  const checker = { verdict: "allow" };
  const media = {
    on: true,
    check: async (item) => {
      checked.push(item);
      return { verdict: checker.verdict };
    }
  };
  const uploads = {
    readSingleMultipartFile: async (request) => {
      const stream = Readable.from([request.upload.bytes]);
      stream.truncated = false;
      return { fileName: request.upload.name, mimeType: request.upload.type, stream };
    }
  };
  const pages = { pathChanged: async () => {} };
  const apps = { pagesOf: async () => ({ pages: [], more: false }) };
  const routes = registeredRoutes((http) => registerRoutes(http, { files: { store, apps, storage: null, pages, media }, records, uploads }));
  /** A person's request to the files route `route` (its path after /api/w/:workspaceSlug/files): its status and body. */
  async function call(method, route, { homeId, userId, query = {}, body = undefined, upload = undefined }) {
    const request = { params: { workspaceSlug: `home-${homeId}` }, query, body, upload, headers: {}, workspace: { id: homeId }, user: { id: userId }, callOptions: async () => memberOptions({ userId, homeId }) };
    return callRoute(routes.get(`${method} /api/w/:workspaceSlug/files${route}`).handler, request, { status: 200 });
  }
  return { call, store, checked, checker };
}

test("a person's upload in a chat with others goes in the chat's folder, through the picture check, for everyone there", async (context) => {
  const { call, store, checked, checker } = await filesRoutes(context);
  const { homeId, anna, ben, carla, chef } = await rossiHome(context);
  // People alone (Anna and Ben), and people with a bot (Anna, Ben and Chef).
  const talk = await seedChat(knex, { homeId, kind: "public", title: "Talk", people: [anna, ben] });
  const kitchen = await seedChat(knex, { homeId, kind: "private", title: "Kitchen", people: [anna, ben], bots: [chef] });

  const sent = await call("POST", "/upload", { homeId, userId: ben, query: { chat: talk.id }, upload: { name: "oak.png", type: "image/png", bytes: PICTURE } });
  assert.deepEqual([sent.status, sent.body.path], [200, "/files/chat/Uploads/oak.png"], "in the chat's own folder");
  assert.deepEqual(checked.map((item) => [item.origin, item.workspaceId, item.userId, item.botId, item.conversationId, item.path, item.place.chatId]),
    [["upload", homeId, ben, null, talk.id, "/files/chat/Uploads/oak.png", talk.id]], "checked first, as Ben's upload in that chat");
  const kept = await store.resolve(store.placeFor({ homeId, chatId: talk.id, chatKind: "public" }), "/files/chat/Uploads/oak.png");
  assert.deepEqual(await fs.readFile(kept), PICTURE);
  // Anna, in the chat, finds it there; so does Carla, who isn't in it but may open a Public chat.
  for (const person of [anna, carla]) {
    const listing = await call("GET", "", { homeId, userId: person, query: { chat: talk.id, folder: "/files/chat/Uploads" } });
    assert.equal(listing.status, 200);
    assert.deepEqual(listing.body.entries.map((entry) => entry.path), ["/files/chat/Uploads/oak.png"]);
  }

  // With a bot there too it's the chat's folder (the bot's own folder isn't the chat's), checked as the person's in it.
  const withChef = await call("POST", "/upload", { homeId, userId: anna, query: { chat: kitchen.id, bot: chef }, upload: { name: "plan.png", type: "image/png", bytes: PICTURE } });
  assert.deepEqual([withChef.status, withChef.body.path], [200, "/files/chat/Uploads/plan.png"]);
  assert.deepEqual([checked.at(-1).userId, checked.at(-1).botId, checked.at(-1).conversationId], [anna, chef, kitchen.id]);
  const name = await call("POST", "/upload", { homeId, userId: ben, query: { chat: kitchen.id }, upload: { name: "plan.png", type: "image/png", bytes: PICTURE } });
  assert.equal(name.body.path, "/files/chat/Uploads/plan (2).png", "a name already there gets a number");

  // A file that isn't a picture or video isn't sent to the checker.
  const before = checked.length;
  const note = await call("POST", "/upload", { homeId, userId: ben, query: { chat: talk.id }, upload: { name: "note.md", type: "text/markdown", bytes: NOTE } });
  assert.deepEqual([note.status, note.body.path, checked.length], [200, "/files/chat/Uploads/note.md", before]);

  // One the checker blocks, or can't check now, is refused, and nothing of it is kept.
  for (const [verdict, refusal] of [["block", { status: 422, code: "media_blocked" }], ["unavailable", { status: 503, code: "media_check_unavailable" }]]) {
    checker.verdict = verdict;
    const refused = await call("POST", "/upload", { homeId, userId: ben, query: { chat: talk.id }, upload: { name: `${verdict}.png`, type: "image/png", bytes: PICTURE } });
    assert.deepEqual({ status: refused.status, code: refused.body?.code }, refusal, verdict);
  }
  const listing = await call("GET", "", { homeId, userId: anna, query: { chat: talk.id, folder: "/files/chat/Uploads" } });
  assert.deepEqual(listing.body.entries.map((entry) => entry.path).sort(), ["/files/chat/Uploads/note.md", "/files/chat/Uploads/oak.png"]);
});

test("someone who can't open a private chat reaches its files by no route", async (context) => {
  const { call, store, checked } = await filesRoutes(context);
  const { homeId, anna, ben, carla, chef } = await rossiHome(context);
  const kitchen = await seedChat(knex, { homeId, kind: "private", title: "Kitchen", people: [anna, ben], bots: [chef] });
  const sent = await call("POST", "/upload", { homeId, userId: ben, query: { chat: kitchen.id }, upload: { name: "list.md", type: "text/markdown", bytes: NOTE } });
  assert.equal(sent.body.path, "/files/chat/Uploads/list.md");
  const file = await store.resolve(store.placeFor({ homeId, chatId: kitchen.id, chatKind: "private" }), "/files/chat/Uploads/list.md");

  const picked = "/files/chat/Uploads/list.md";
  const routes = [
    ["GET", "", { folder: "/files/chat/Uploads" }, undefined, "the listing"],
    ["GET", "/preview", { path: picked }, undefined, "the viewer's preview"],
    ["GET", "/content", { path: picked }, undefined, "the file"],
    ["GET", "/content", { path: picked, download: "1" }, undefined, "its download"],
    ["POST", "/upload", {}, undefined, "an upload into it"],
    ["POST", "/move", {}, { from: picked, to: "/files/shared/list.md" }, "moving it out"],
    ["POST", "/folder", {}, { path: "/files/chat/Mine" }, "a new folder"],
    ["POST", "/check", {}, { path: picked, line: 1, checked: true }, "ticking its checklist"],
    ["DELETE", "", { path: picked }, undefined, "deleting it"]
  ];
  for (const query of [{ chat: kitchen.id }, { chat: kitchen.id, bot: chef }]) {
    for (const [method, route, extra, body, what] of routes) {
      const upload = route === "/upload" ? { name: "in.png", type: "image/png", bytes: PICTURE } : undefined;
      const answer = await call(method, route, { homeId, userId: carla, query: { ...query, ...extra }, body, upload });
      assert.deepEqual({ status: answer.status, code: answer.body?.code }, NOT_HERE, `${what}, ${query.bot ? "with its bot" : "the chat's"}`);
    }
  }
  assert.equal(await fs.readFile(file, "utf8"), NOTE.toString(), "the file is as it was");
  assert.equal(checked.length, 0, "nothing of Carla's was checked, so nothing was read");
  const own = await call("GET", "/content", { homeId, userId: anna, query: { chat: kitchen.id, path: picked } });
  assert.deepEqual([own.status, await text(own.body)], [200, NOTE.toString()], "while Anna, who's in it, opens it");
});

// A chat's files change only by one of its people (D-74 amended 2026-12-23), as its Library and its messages do: Carla
// may open the public room Talk and read its files, but changes nothing there until she joins it.
test("someone who reads a public room without joining it can't upload, move, delete or tick its files: 403 join first, and the file stays", async (context) => {
  const { call, store, checked } = await filesRoutes(context);
  const { homeId, anna, ben, carla, chef } = await rossiHome(context);
  const talk = await seedChat(knex, { homeId, kind: "public", title: "Talk", people: [anna, ben], bots: [chef] });
  const picked = "/files/chat/Uploads/list.md";
  assert.equal((await call("POST", "/upload", { homeId, userId: ben, query: { chat: talk.id }, upload: { name: "list.md", type: "text/markdown", bytes: NOTE } })).body.path, picked);
  const file = await store.resolve(store.placeFor({ homeId, chatId: talk.id, chatKind: "public" }), picked);
  const routes = [
    ["POST", "/upload", {}, undefined, "an upload into it"],
    ["POST", "/move", {}, { from: picked, to: "/files/chat/moved.md" }, "moving it"],
    ["POST", "/folder", {}, { path: "/files/chat/Mine" }, "a new folder"],
    ["POST", "/check", {}, { path: picked, line: 1, checked: true }, "ticking its checklist"],
    ["DELETE", "", { path: picked }, undefined, "deleting it"]
  ];
  const before = checked.length;
  for (const query of [{ chat: talk.id }, { chat: talk.id, bot: chef }]) {
    for (const [method, route, extra, body, what] of routes) {
      const upload = route === "/upload" ? { name: "in.png", type: "image/png", bytes: PICTURE } : undefined;
      const answer = await call(method, route, { homeId, userId: carla, query: { ...query, ...extra }, body, upload });
      assert.deepEqual({ status: answer.status, body: answer.body }, {
        status: 403,
        body: { error: "Join this room to change its files.", code: "bots_chat_join_first", params: {} }
      }, `${what}, ${query.bot ? "with its bot" : "the chat's"}`);
    }
  }
  assert.equal(await fs.readFile(file, "utf8"), NOTE.toString(), "the file is as it was");
  assert.deepEqual((await call("GET", "", { homeId, userId: carla, query: { chat: talk.id, folder: "/files/chat" } })).body.entries.map((entry) => entry.path),
    ["/files/chat/Uploads"], "nothing was moved or made");
  assert.equal(checked.length, before, "nothing of Carla's was checked");
  const read = await call("GET", "/content", { homeId, userId: carla, query: { chat: talk.id, path: picked } });
  assert.deepEqual([read.status, await text(read.body)], [200, NOTE.toString()], "she still reads it");
});

test("an upload never writes through a link a bot's command left in the folder: the link's name counts as taken", async (context) => {
  const { call, store } = await filesRoutes(context);
  const { homeId, anna } = await rossiHome(context);
  const talk = await seedChat(knex, { homeId, kind: "public", title: "Talk", people: [anna] });
  // A link a command made (`ln -s`), to a file outside the home's folders that isn't there yet.
  const outside = await tempFolder(context, "mercbot-upload-outside-");
  const uploads = await store.resolve(store.placeFor({ homeId, chatId: talk.id, chatKind: "public" }), "/files/chat/Uploads");
  await fs.mkdir(uploads, { recursive: true });
  await fs.symlink(path.join(outside, "planted.md"), path.join(uploads, "note.md"));

  const sent = await call("POST", "/upload", { homeId, userId: anna, query: { chat: talk.id }, upload: { name: "note.md", type: "text/markdown", bytes: NOTE } });
  assert.deepEqual([sent.status, sent.body.path], [200, "/files/chat/Uploads/note (2).md"]);
  assert.deepEqual(await fs.readdir(outside), [], "nothing was written where the link leads");
  assert.equal(await fs.readFile(path.join(uploads, "note (2).md"), "utf8"), NOTE.toString());
  assert.equal(await fs.readlink(path.join(uploads, "note.md")), path.join(outside, "planted.md"), "the link is as the command left it");
});

// A file in a home may be bigger than a server can hold in memory (a bot's command writes up to 4 GB): the file itself
// is sent as it's read, and the viewer's preview of text or a CSV reads only the start it shows. A sparse file stands in
// for a big one, taking no room on the disk.
const BIG = 3 * 1024 ** 3;

test("a file bigger than the server could hold in memory is sent as it's read from the disk", async (context) => {
  const { call, store } = await filesRoutes(context);
  const { homeId, anna } = await rossiHome(context);
  const talk = await seedChat(knex, { homeId, kind: "public", title: "Talk", people: [anna] });
  const file = await store.resolve(store.placeFor({ homeId, chatId: talk.id, chatKind: "public" }), "/files/chat/video.bin");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, "start");
  await fs.truncate(file, BIG);
  const answer = await call("GET", "/content", { homeId, userId: anna, query: { chat: talk.id, path: "/files/chat/video.bin" } });
  assert.equal(answer.status, 200);
  assert.ok(answer.body instanceof Readable, "a stream of the file, not the file read whole");
  const first = await new Promise((resolve, reject) => answer.body.once("data", resolve).once("error", reject));
  answer.body.destroy();
  assert.equal(first.subarray(0, 5).toString(), "start");
});

test("the viewer's preview of a big text file or CSV reads only the start it shows", async (context) => {
  const { call, store } = await filesRoutes(context);
  const { homeId, anna } = await rossiHome(context);
  const talk = await seedChat(knex, { homeId, kind: "public", title: "Talk", people: [anna] });
  const place = store.placeFor({ homeId, chatId: talk.id, chatKind: "public" });
  for (const [name, start] of [["notes.txt", "Rome in May\n"], ["costs.csv", "item,cost\noak,120\n"]]) {
    const file = await store.resolve(place, `/files/chat/${name}`);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, start);
    await fs.truncate(file, BIG);
  }
  const notes = await call("GET", "/preview", { homeId, userId: anna, query: { chat: talk.id, path: "/files/chat/notes.txt" } });
  assert.deepEqual([notes.status, notes.body.kind, notes.body.more], [200, "text", true]);
  assert.equal(notes.body.text, `Rome in May\n${"\0".repeat(200000 - 12)}`);
  const sheet = await call("GET", "/preview", { homeId, userId: anna, query: { chat: talk.id, path: "/files/chat/costs.csv" } });
  assert.deepEqual([sheet.status, sheet.body], [200, { kind: "sheet", sheets: [{ name: "Sheet", rows: [["item", "cost"], ["oak", "120"]], more: true }], more: false }]);
});

test("the viewer's preview of an .xlsx that unpacks to more than it reads is refused, saying why", async (context) => {
  const { call, store } = await filesRoutes(context);
  const { homeId, anna } = await rossiHome(context);
  const talk = await seedChat(knex, { homeId, kind: "public", title: "Talk", people: [anna] });
  const file = await store.resolve(store.placeFor({ homeId, chatId: talk.id, chatKind: "public" }), "/files/chat/bomb.xlsx");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, zipOf(xlsxParts({ name: "Gaps", cell: "Port", declared: 3 * 1024 ** 3 })));
  const preview = await call("GET", "/preview", { homeId, userId: anna, query: { chat: talk.id, path: "/files/chat/bomb.xlsx" } });
  assert.deepEqual({ status: preview.status, code: preview.body?.code, error: preview.body?.error }, {
    status: 413, code: "files_preview_too_big", error: "This spreadsheet is too big to preview: it unpacks to more than 30 MB. Download it to open it."
  });
});

test("an upload goes only in a folder the page shows, whatever name the folder is given", async (context) => {
  const { call } = await filesRoutes(context);
  const { homeId, anna } = await rossiHome(context);
  const talk = await seedChat(knex, { homeId, kind: "public", title: "Talk", people: [anna] });
  for (const folder of ["__proto__", "constructor", "toString", "/files/chat/../../x", "/etc"]) {
    const sent = await call("POST", "/upload", { homeId, userId: anna, query: { chat: talk.id, folder }, upload: { name: "note.md", type: "text/markdown", bytes: NOTE } });
    assert.deepEqual({ status: sent.status, code: sent.body?.code }, { status: 400, code: "files_file_destination_invalid" }, folder);
  }
});
