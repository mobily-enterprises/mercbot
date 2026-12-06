import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test, { after, before } from "node:test";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { startStandInModel } from "../../tools/standInModel.mjs";
import { turnDoubles } from "../support/botDoubles.mjs";
import { PICTURE } from "../support/browser.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// make_picture's size and shape (D-273): the bot picks Gemini's imageSize (1K, 2K or 4K) and aspectRatio from what was
// asked, and the request carries them, with every picture given to edit or combine; the meter hands the size to the
// recorder. Gemini is the stand-in model, over HTTP, as a test copy reaches it.

// Bot 13's turn for person 12 in public chat 14 of home 11, its seat there 15.
const SEAT = Object.freeze({ id: "13", workspace_id: "11", user_id: "12", chat_id: "14", chat_bot_id: "15", chat: { id: "14", kind: "public" } });
const ASK = Object.freeze({ acknowledgement: "I'll draw it now.", prompt: "A summer fair poster with the title \"Summer Fair\"", title: "Summer Fair", caption: "The fair's poster" });

let standIn;
before(async () => {
  standIn = await startStandInModel();
});
after(() => standIn?.stop());

/** A turn on a real file store holding the pictures `uploads` names in /files/chat/Uploads; the Gemini requests it sends. */
async function turn(t, uploads = []) {
  const store = fileStoreIn(await tempFolder(t, "mb-picture-sizes-"));
  const place = store.placeFor({ homeId: SEAT.workspace_id, chatId: SEAT.chat_id, chatKind: "public", botId: SEAT.id });
  await store.prepare(place);
  for (const [index, name] of uploads.entries()) {
    const real = await store.resolve(place, `/files/chat/Uploads/${name}`);
    await mkdir(path.dirname(real), { recursive: true });
    await writeFile(real, Buffer.concat([PICTURE, Buffer.from([index])]));
  }
  const already = standIn.requests.length;
  const run = buildTools(turnDoubles({
    env: testServerEnv({ APP_ENV: "test", AI_IMAGES_PROVIDER: "gemini", MERCBOT_TEST_AI_URL: standIn.url }),
    computer: null,
    files: { store, apps: { session: () => ({ close() {} }) } },
    place,
    seat: SEAT
  }));
  return { tools: run.tools, sent: () => standIn.requests.slice(already).filter((request) => request.kind === "images") };
}

const SHAPES = ["1:1", "1:4", "1:8", "2:3", "3:2", "3:4", "4:1", "4:3", "4:5", "5:4", "8:1", "9:16", "16:9", "21:9"];

test("make_picture takes a size of 1K, 2K or 4K and a shape from Gemini's list, and refuses any other", async (t) => {
  const schema = (await turn(t)).tools.makePicture.inputSchema;
  for (const size of ["1K", "2K", "4K"]) assert.equal(schema.safeParse({ ...ASK, size }).success, true, size);
  for (const size of ["512", "0.5K", "2k", "8K", "2048"]) assert.equal(schema.safeParse({ ...ASK, size }).success, false, size);
  for (const aspectRatio of SHAPES) assert.equal(schema.safeParse({ ...ASK, aspectRatio }).success, true, aspectRatio);
  for (const aspectRatio of ["1:1.414", "A4", "2:1", "3:5", "portrait"]) assert.equal(schema.safeParse({ ...ASK, aspectRatio }).success, false, aspectRatio);
});

test("the bot is told posters and prints are 4K and portrait 2:3, ordinary pictures 1K, and that a size or shape the person names wins", async (t) => {
  const { shape } = (await turn(t)).tools.makePicture.inputSchema;
  assert.equal(
    shape.size.description,
    "1K for ordinary pictures. 4K for a poster, a print, a flyer or anything printed or shown large. 2K when the person wants it sharper or bigger than usual. A size the person names always wins."
  );
  assert.equal(
    shape.aspectRatio.description,
    "Width:height. Left out, a new picture is portrait 3:4 and an edited one keeps its own shape. A poster or A-size print (A4, A3: 1:1.41) is 2:3, the closest portrait shape; a banner, slide or desktop wallpaper 16:9; a phone wallpaper or story 9:16; an icon or profile picture 1:1. A shape the person names always wins."
  );
});

test("a picture is asked of Gemini at the size and shape the bot gives", async (t) => {
  const { tools, sent } = await turn(t);
  assert.equal((await tools.makePicture.execute({ ...ASK, size: "4K", aspectRatio: "2:3" })).status, "shown");
  assert.deepEqual(sent().map((request) => request.generationConfig.imageConfig), [{ aspectRatio: "2:3", imageSize: "4K" }]);
});

test("a picture asks for an image alone, at the model's lowest thinking, which is billed whether shown or not", async (t) => {
  const { tools, sent } = await turn(t);
  await tools.makePicture.execute({ ...ASK, size: "2K" });
  const [request] = sent();
  assert.deepEqual(request.generationConfig.responseModalities, ["IMAGE"]);
  assert.deepEqual(request.generationConfig.thinkingConfig, { thinkingLevel: "minimal" });
});

test("a size the bot names is the one asked for, whatever the prompt says", async (t) => {
  const { tools, sent } = await turn(t);
  await tools.makePicture.execute({ ...ASK, prompt: "An A3 poster for the summer fair, to print large", size: "1K", aspectRatio: "2:3" });
  assert.deepEqual(sent().map((request) => request.generationConfig.imageConfig), [{ aspectRatio: "2:3", imageSize: "1K" }]);
});

test("a new picture given no size or shape is asked at 1K, portrait 3:4", async (t) => {
  const { tools, sent } = await turn(t);
  await tools.makePicture.execute(ASK);
  assert.deepEqual(sent().map((request) => request.generationConfig.imageConfig), [{ aspectRatio: "3:4", imageSize: "1K" }]);
});

test("a picture edited from several given pictures sends each, in order, before the prompt, and keeps its shape when none is given", async (t) => {
  const names = ["poster.png", "logo.png", "stage.png", "crowd.png"];
  const { tools, sent } = await turn(t, names);
  const from = names.map((name) => `/files/chat/Uploads/${name}`);
  assert.equal(tools.makePicture.inputSchema.safeParse({ ...ASK, from }).success, true, "four pictures to combine");
  const fourteen = Array.from({ length: 14 }, (_, index) => `/files/chat/Uploads/p${index}.png`);
  assert.equal(tools.makePicture.inputSchema.safeParse({ ...ASK, from: fourteen }).success, true, "Gemini's 14 reference pictures");
  assert.equal(tools.makePicture.inputSchema.safeParse({ ...ASK, from: [...fourteen, "/files/chat/Uploads/p14.png"] }).success, false, "not 15");

  await tools.makePicture.execute({ ...ASK, prompt: "Put the logo on the poster, top right; use the stage and the crowd as its background", from, size: "2K" });
  const [request] = sent();
  assert.deepEqual(request.contents[0].parts, [
    ...names.map((_, index) => ({ inlineData: { mimeType: "image/png", data: Buffer.concat([PICTURE, Buffer.from([index])]).toString("base64") } })),
    { text: "Put the logo on the poster, top right; use the stage and the crowd as its background" }
  ]);
  assert.deepEqual(request.generationConfig.imageConfig, { imageSize: "2K" });
});

test("the meter hands the recorder the size a picture is asked at", async (t) => {
  const { tools } = await turn(t);
  const calls = [];
  const recorder = { open: async (call) => (calls.push(call), { id: String(calls.length) }), finish: async () => {} };
  await createMeter({ recorder }).track({ userId: "12" }, () => tools.makePicture.execute({ ...ASK, size: "4K", aspectRatio: "2:3" }));
  assert.deepEqual(calls.map((call) => [call.provider, call.pictures, call.pictureSize]), [["gemini", 1, "4K"]]);
});
