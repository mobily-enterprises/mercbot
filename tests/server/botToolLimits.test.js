import assert from "node:assert/strict";
import { mkdir, mkdtemp, open, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// What a bot's tools refuse whatever the model is steered to ask: a file too big to hold is refused by its size before
// any of it is read (read_file's and make_picture's pictures, data_import's CSV), and a run without the person (a
// routine's, an Apps task's) never sends the person's draft card (D-94), as work another bot asked for never does (D-46).

const IMAGES = Object.freeze({ AI_IMAGES_PROVIDER: "gemini", AI_IMAGES_API_KEY: "test-key" });
// Bot 13's turn for person 12 in public chat 14 of home 11, its seat there 15.
const SEAT = Object.freeze({ id: "13", workspace_id: "11", user_id: "12", chat_id: "14", chat_bot_id: "15", chat: { id: "14", kind: "public" } });
// Past what Node reads into one buffer (2 GiB), so reading it at all fails differently from refusing it by its size.
const HUGE = 3 * 1024 * 1024 * 1024;

/** A turn on a real file store holding one huge sparse file at `/files/chat/<name>` (no disk is used for it). */
async function withHugeFile(t, name, extra = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-tool-limits-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const place = store.placeFor({ homeId: SEAT.workspace_id, chatId: SEAT.chat_id, chatKind: "public", botId: SEAT.id });
  await store.prepare(place);
  const real = await store.resolve(place, `/files/chat/${name}`);
  await mkdir(path.dirname(real), { recursive: true });
  const file = await open(real, "w");
  await file.truncate(HUGE);
  await file.close();
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("Nothing is drawn or sent in this test.");
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return buildTools(turnDoubles({
    env: { ...testServerEnv(), ...IMAGES },
    approvals: { decide: async () => "allow" },
    computer: null,
    files: { store, apps: { session: () => ({ close() {} }) } },
    place,
    seat: SEAT,
    ...extra
  }));
}

test("read_file refuses a picture too big to look at by its size, before reading it", async (t) => {
  const { tools } = await withHugeFile(t, "Uploads/huge.png");
  assert.deepEqual(await tools.readFile.execute({ path: "/files/chat/Uploads/huge.png", question: "What is it?" }), {
    error: "This picture is too big to look at (over 10 MB). Ask for a smaller copy."
  });
});

test("make_picture refuses a picture to edit that is too big, by its size, before reading it", async (t) => {
  const { tools } = await withHugeFile(t, "Uploads/huge.png");
  const ask = { acknowledgement: "I'll redraw it.", prompt: "The same, in watercolour", title: "Garden", caption: "The garden", from: ["/files/chat/Uploads/huge.png"] };
  assert.deepEqual(await tools.makePicture.execute(ask), {
    error: "/files/chat/Uploads/huge.png is too big to edit (over 10 MB). Ask for a smaller copy."
  });
});

test("data_import refuses a CSV past the import's size by its size, before reading it", async (t) => {
  const { tools } = await withHugeFile(t, "huge.csv", { apps: { gate: {}, registry: {} } });
  assert.deepEqual(await tools.dataImport.execute({ table: "contacts", path: "/files/chat/huge.csv" }), {
    error: "The file is bigger than 10 MB: split it."
  });
});

/** A turn with one pending email draft card in its chat, and the drafts the turn settled. */
function draftTurn(extra) {
  const settled = [];
  const draft = { id: "77", body: { status: "pending", from: "pat@example.com", to: "kim@example.com", text: "Hi Kim" } };
  const run = buildTools(turnDoubles({
    computer: null,
    seat: SEAT,
    records: {
      work: { routinesOf: async () => [], routineNamed: async () => null },
      turns: {
        messages: async () => [],
        latestMessage: async () => draft,
        planning: () => ({ currentTodos: async () => undefined, mergeTodos: async () => {}, jobNotes: async () => null, setJobNotes: async () => {} })
      },
      chats: { readableFrom: async () => [], people: async () => [], bots: async () => [] },
      readers: { forBot: () => ({}), of: () => null },
      directory: { findBot: async () => null, listHomeBots: async () => [], chatBotOf: async () => null }
    },
    settleDraft: async (id, input) => {
      settled.push([id, input.action]);
      return { messages: [{ body: { status: "sent" } }] };
    },
    ...extra
  }));
  return { run, settled };
}

const WITHOUT_PERSON = { error: "This run works without the person, so it never sends their draft: they press Send on its card." };

test("a routine's run never presses Send on the person's email draft card", async () => {
  const { run, settled } = draftTurn({ routineRun: true });
  assert.deepEqual(await run.tools.sendDraft.execute({}), WITHOUT_PERSON);
  assert.deepEqual(settled, []);
});

test("an Apps task's run (a watch, a button's task) never presses Send on the person's email draft card", async () => {
  const { run, settled } = draftTurn({ appsVia: { kind: "watch", watchId: "4" } });
  assert.deepEqual(await run.tools.sendDraft.execute({}), WITHOUT_PERSON);
  assert.deepEqual(settled, []);
});

test("the person's own turn sends the draft they told the bot to send", async () => {
  const { run, settled } = draftTurn({});
  assert.deepEqual(await run.tools.sendDraft.execute({}), { status: "sent", from: "pat@example.com", to: "kim@example.com" });
  assert.deepEqual(settled, [["77", "send"]]);
});

const PRIVATE_SEAT = Object.freeze({ ...SEAT, chat: { id: "14", kind: "private" } });
const PRIVATE_PICTURE =
  "That file is in this private chat, and an app's tile is the whole home's: draw the picture with make_picture here, or copy the file to /files/shared with transfer_file first, which asks the person.";

test("in a private chat app_set_icon refuses the chat's own files for a tile the whole home sees, however the path is written", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-tool-limits-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const place = store.placeFor({ homeId: SEAT.workspace_id, chatId: SEAT.chat_id, chatKind: "private", botId: SEAT.id });
  await store.prepare(place);
  const photo = await store.resolve(place, "/files/chat/Uploads/photo.png");
  await mkdir(path.dirname(photo), { recursive: true });
  const handle = await open(photo, "w");
  await handle.close();
  const put = [];
  const { tools } = buildTools(turnDoubles({
    computer: null,
    files: { store },
    place,
    seat: PRIVATE_SEAT,
    isBuilder: true,
    apps: { icons: { putPicture: async (_actor, app, picture) => put.push([app, picture.name]) } }
  }));
  for (const picture of ["/files/chat/Uploads/photo.png", "/files/chat/Pictures/../Uploads/photo.png"]) {
    assert.deepEqual(await tools.appSetIcon.execute({ app: "garden", picture }), { error: PRIVATE_PICTURE }, picture);
  }
  assert.deepEqual(put, []);
});

test("in a private chat app_set_icon takes from the Pictures folder only a picture this reply drew", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-tool-limits-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const place = store.placeFor({ homeId: SEAT.workspace_id, chatId: SEAT.chat_id, chatKind: "private", botId: SEAT.id });
  await store.prepare(place);
  // The person's own photo, moved into the chat's Pictures folder.
  const photo = await store.resolve(place, "/files/chat/Pictures/holiday.png");
  await mkdir(path.dirname(photo), { recursive: true });
  await (await open(photo, "w")).close();
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: Buffer.from("drawn").toString("base64") } }] } }]
  }), { status: 200 });
  t.after(() => {
    globalThis.fetch = original;
  });
  const put = [];
  const { tools } = buildTools(turnDoubles({
    env: { ...testServerEnv(), ...IMAGES },
    computer: null,
    files: { store, apps: { session: () => ({ close() {} }) } },
    place,
    seat: PRIVATE_SEAT,
    isBuilder: true,
    apps: { icons: { putPicture: async (_actor, app, picture) => put.push([app, picture.name]) } }
  }));
  assert.deepEqual(await tools.appSetIcon.execute({ app: "garden", picture: "/files/chat/Pictures/holiday.png" }), { error: PRIVATE_PICTURE });
  const drawn = await tools.makePicture.execute({ acknowledgement: "Drawing it.", prompt: "A garden tile", title: "Garden", caption: "A garden" });
  assert.equal(drawn.paths.length, 1);
  assert.equal((await tools.appSetIcon.execute({ app: "garden", picture: drawn.paths[0] })).status, "changed");
  assert.deepEqual(put, [["garden", drawn.paths[0].split("/").pop()]]);
});

test("transfer_file names only the bot's folders, never a folder itself, and asks before anything moves", async () => {
  const { tools, after } = buildTools(turnDoubles({ computer: null, seat: SEAT, approvals: { decide: async () => "allow" } }));
  const outside = { error: "Name paths in /files/chat, /files/bot or /files/shared. A room's files are /files/chat/… with its name in `room`." };
  assert.deepEqual(await tools.transferFile.execute({ mode: "copy", from: { path: "/etc/passwd/x" }, to: { folder: "/files/shared" } }), outside);
  assert.deepEqual(await tools.transferFile.execute({ mode: "copy", from: { path: "/files/chat/a.txt" }, to: { folder: "/files/bot/x", room: "Garden" } }), outside);
  assert.deepEqual(await tools.transferFile.execute({ mode: "move", from: { path: "/files/shared" }, to: { folder: "/files/chat" } }),
    { error: "Name a file or folder, not one of the folders themselves." });
  assert.deepEqual(after, [], "no card was made");
});
