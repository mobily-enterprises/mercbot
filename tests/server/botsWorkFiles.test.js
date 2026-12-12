import assert from "node:assert/strict";
import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test, { after, before } from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { startStandInModel } from "../../tools/standInModel.mjs";
import { turnDoubles } from "../support/botDoubles.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// Work another bot asked for (viaBot, D-46) only reads the chat's files and the home's, as its commands do (D-47, D-112
// amended 2026-12-12): every file tool that writes (move_file, save_page, make_picture…) is refused there in words, and
// nothing in /files/chat or /files/shared changes. The bot's own folder it writes as the chat allows. The person's own
// turn writes in all three, as ever. Pictures are the stand-in model's, over HTTP, as a test copy reaches them.

// Bot 13's turn for person 12 in Public chat 14 of home 11, its seat there 15.
const SEAT = Object.freeze({ id: "13", workspace_id: "11", user_id: "12", chat_id: "14", chat_bot_id: "15", chat: { id: "14", kind: "public" } });
const ASKED_WORDS = (folder) =>
  `This is work another bot asked for, so you only read ${folder}: nothing was changed there. Do the job without changing it, or say what's needed.`;

const ASK = Object.freeze({ acknowledgement: "I'll draw it now.", prompt: "A summer fair poster with the title \"Summer Fair\"", title: "Summer Fair", caption: "The fair's poster" });

let standIn;
before(async () => {
  standIn = await startStandInModel();
});
after(() => standIn?.stop());

/** A turn on a real file store whose three folders each hold notes.txt, in work another bot asked for or the person's own. */
async function turn(t, viaBot) {
  const dir = await tempFolder(t, "mb-bots-work-files-");
  const store = fileStoreIn(dir);
  const place = store.placeFor({ homeId: SEAT.workspace_id, chatId: SEAT.chat_id, chatKind: "public", botId: SEAT.id });
  const folders = await store.prepare(place);
  for (const folder of ["chat", "bot", "shared"]) await writeFile(path.join(folders[folder], "notes.txt"), `${folder}'s notes`);
  const posted = [];
  const already = standIn.requests.length;
  const run = buildTools(turnDoubles({
    env: testServerEnv({ APP_ENV: "test", AI_IMAGES_PROVIDER: "gemini", MERCBOT_TEST_AI_URL: standIn.url }),
    computer: null,
    files: { store, apps: { session: () => ({ close() {} }) } },
    place,
    seat: SEAT,
    viaBot,
    post: async (messages) => posted.push(...messages)
  }));
  const contents = async () => Object.fromEntries(await Promise.all(["chat", "bot", "shared"].map(async (folder) => [folder, (await readdir(folders[folder])).sort()])));
  return { run, posted, contents, pictureRequests: () => standIn.requests.slice(already).filter((request) => request.kind === "images") };
}

test("in work another bot asked for, move_file in /files/chat or /files/shared is refused in words and moves nothing", async (t) => {
  const { run, contents } = await turn(t, true);
  for (const folder of ["/files/chat", "/files/shared"]) {
    assert.deepEqual(await run.tools.moveFile.execute({ from: `${folder}/notes.txt`, to: `${folder}/renamed.txt` }), { error: ASKED_WORDS(folder) });
  }
  assert.deepEqual(await contents(), { chat: ["notes.txt"], bot: ["notes.txt"], shared: ["notes.txt"] });
});

test("in work another bot asked for, move_file in the bot's own folder of a Public chat still moves it", async (t) => {
  const { run, contents } = await turn(t, true);
  assert.deepEqual(await run.tools.moveFile.execute({ from: "/files/bot/notes.txt", to: "/files/bot/renamed.txt" }), { status: "moved", path: "/files/bot/renamed.txt" });
  assert.deepEqual(await contents(), { chat: ["notes.txt"], bot: ["renamed.txt"], shared: ["notes.txt"] });
});

test("in work another bot asked for, save_page in /files/chat is refused in words and saves nothing", async (t) => {
  const { run, contents } = await turn(t, true);
  const page = { title: "Spring plan", content: "# Spring plan\n\nPlant the beans in March, the tomatoes in April.", path: "/files/chat/Pages/spring-plan.md" };
  assert.deepEqual(await run.tools.savePage.execute(page), { error: ASKED_WORDS("/files/chat") });
  assert.deepEqual(await contents(), { chat: ["notes.txt"], bot: ["notes.txt"], shared: ["notes.txt"] });
});

test("in work another bot asked for, make_picture is refused in words before anything is drawn, and nothing is kept", async (t) => {
  const { run, posted, contents, pictureRequests } = await turn(t, true);
  assert.deepEqual(await run.tools.makePicture.execute(ASK), { error: ASKED_WORDS("/files/chat") });
  // make_picture answered it, so the reply isn't sent back to make one.
  assert.deepEqual([pictureRequests(), posted, run.madePicture()], [[], [], true], "nothing drawn, no line, answered");
  assert.deepEqual(await contents(), { chat: ["notes.txt"], bot: ["notes.txt"], shared: ["notes.txt"] });
});

test("in the person's own turn, move_file renames in /files/chat and /files/shared", async (t) => {
  const { run, contents } = await turn(t, false);
  for (const folder of ["/files/chat", "/files/shared"]) {
    assert.deepEqual(await run.tools.moveFile.execute({ from: `${folder}/notes.txt`, to: `${folder}/renamed.txt` }), { status: "moved", path: `${folder}/renamed.txt` });
  }
  assert.deepEqual(await contents(), { chat: ["renamed.txt"], bot: ["notes.txt"], shared: ["renamed.txt"] });
});

test("in the person's own turn, make_picture keeps the picture in /files/chat/Pictures", async (t) => {
  const now = Date.UTC(2026, 11, 12, 9);
  t.mock.timers.enable({ apis: ["Date"], now });
  const { run, pictureRequests } = await turn(t, false);
  const made = await run.tools.makePicture.execute(ASK);
  assert.deepEqual([made.status, made.paths, pictureRequests().length], ["shown", [`/files/chat/Pictures/summer-fair-${now.toString(36)}.png`], 1]);
});
