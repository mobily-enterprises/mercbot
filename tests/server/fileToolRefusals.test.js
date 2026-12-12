import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { routeFetch } from "../support/routeFetch.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// What the bot's file tools refuse before doing anything (fileTools.js): a transfer of a file that isn't there asks the
// person nothing, a page copy is made only of a page, and a picture is edited only from a picture, with nothing drawn.

// The images kind of AI set up (D-72), so make_picture is on; nothing reaches a provider here.
const IMAGES = Object.freeze({ AI_IMAGES_PROVIDER: "gemini", AI_IMAGES_API_KEY: "test-key" });
// Bot 13's turn for person 12 in public chat 14 of home 11, its seat there 15.
const SEAT = Object.freeze({ id: "13", workspace_id: "11", user_id: "12", chat_id: "14", chat_bot_id: "15", chat: { id: "14", kind: "public" } });

/** A turn on a real file store holding /files/chat/notes.txt; every request that leaves the server is kept and refused. */
async function fileTurn(context) {
  const store = fileStoreIn(await tempFolder(context, "mb-file-refusals-"));
  const place = store.placeFor({ homeId: SEAT.workspace_id, chatId: SEAT.chat_id, chatKind: "public", botId: SEAT.id });
  await store.prepare(place);
  await writeFile(await store.resolve(place, "/files/chat/notes.txt"), "Buy milk.\n");
  const reached = routeFetch(context, {}, {
    record: ({ url }) => url,
    otherwise: (_url, { url }) => {
      throw new Error(`Nothing is drawn or sent in this test: ${url}`);
    }
  });
  const run = buildTools(turnDoubles({
    env: { ...testServerEnv(), ...IMAGES },
    approvals: { decide: async () => "allow" },
    computer: null,
    files: { store, apps: { session: () => ({ close() {} }) } },
    place,
    seat: SEAT
  }));
  return { run, store, place, reached };
}

test("transfer_file of a file that isn't there is refused, and the person is shown no card", async (context) => {
  const { run } = await fileTurn(context);
  const asked = { mode: "copy", from: { path: "/files/chat/Budget.xlsx" }, to: { folder: "/files/shared" } };
  assert.deepEqual(await run.tools.transferFile.execute(asked), { error: "/files/chat/Budget.xlsx isn't there. list_files shows the files." });
  assert.deepEqual(run.after, []);
});

test("keep_page_copy of a file that isn't one of the bot's pages is refused, and no copy is saved", async (context) => {
  const { run } = await fileTurn(context);
  assert.deepEqual(await run.tools.keepPageCopy.execute({ path: "/files/chat/notes.txt" }), { error: "Give the path of one of your HTML pages, from its card." });
  assert.deepEqual(run.savedFiles(), []);
});

test("make_picture refuses to edit from a file that isn't a picture, and draws nothing", async (context) => {
  const { run, store, place, reached } = await fileTurn(context);
  const ask = { acknowledgement: "I'll redraw it.", prompt: "The list as a poster", title: "Shopping", caption: "The shopping list", from: ["/files/chat/notes.txt"] };
  assert.deepEqual(await run.tools.makePicture.execute(ask), { error: "/files/chat/notes.txt isn't a picture." });
  assert.deepEqual(reached, [], "no provider was asked to draw");
  assert.equal(run.madePicture(), false);
  assert.deepEqual((await store.list(place)).chat.map((file) => file.path), ["/files/chat/notes.txt"], "no picture was kept");
});
