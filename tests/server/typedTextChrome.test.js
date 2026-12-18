import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { BOT, chromeForFile, missing } from "../support/chromeComputers.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { fingerprint } from "../../packages/computer/src/server/webPage.js";

// D-187 with a real Chromium: text the bot types goes into the field exactly, every line of it, in a plain box and in a
// rich one (contenteditable, as a social site's composer is); `replace` clears the box first, else it's added at the
// end; and a field that isn't there, or isn't a box, gets nothing typed and says so. Each answer says what the box holds.

// One Chrome for the file: each test opens a composer of its own (/compose?<test>), so none sees what another typed.
const { site, computer, person, folderOf } = missing ? {} : await chromeForFile();

const POST = [
  "Bring a coat. The evening gets cold by the river.",
  "https://youtu.be/example",
  "Riverside Shorts: nine short films from five countries, shown outdoors. Ünïcödé, “quotes” and 🎬 too.",
  "",
  "Tickets: https://tickets.example/films/riverside-shorts"
].join("\n");

/**
 * A typing step, typed a key at a time with a person's pause between keys (webPage.js typeKeys, D-310): the pauses pass
 * on the test's clock, at their real length, while Chrome takes each key.
 */
async function typing(context, step) {
  const clock = moduleClock(context, "packages/computer/src/server/webPage.js");
  let done = false;
  const result = step().finally(() => (done = true));
  while (!done) {
    await new Promise((resolve) => setImmediate(resolve));
    await clock.advance(120);
  }
  context.mock.restoreAll();
  return result;
}

test("a long text with line breaks is typed exactly into a plain box and a rich one", { skip: missing || false }, async (context) => {
  await computer.browse(BOT, `${site}/compose?typing`);
  const own = await person();
  const page = (await own.pages()).find((tab) => tab.url() === `${site}/compose?typing`);
  const act = (...args) => typing(context, () => computer.act(...args));

  const plain = await act(BOT, "Plain box", { text: POST });
  assert.equal(plain.success, true, plain.message);
  assert.equal(await page.$eval("textarea", (box) => box.value), POST, "every line, as given");
  assert.equal(plain.field, POST, "the answer says what the box holds");

  const rich = await act(BOT, "Rich box", { text: POST });
  assert.equal(rich.success, true, rich.message);
  assert.equal(await page.$eval("[contenteditable]", (box) => box.innerText.replace(/\n+$/u, "")), POST);

  const added = await act(BOT, "Plain box", { text: "\nSee you there." });
  assert.equal(added.success, true, added.message);
  assert.equal(await page.$eval("textarea", (box) => box.value), `${POST}\nSee you there.`, "added at the end");
  const replaced = await act(BOT, "Plain box", { text: "Only this.", replace: true });
  assert.equal(replaced.success, true);
  assert.equal(await page.$eval("textarea", (box) => box.value), "Only this.", "replace clears it first");
});

test("a field that isn't there, or isn't a box, gets nothing typed and says so", { skip: missing || false }, async () => {
  await computer.browse(BOT, `${site}/compose?no-box`);
  const gone = await computer.act(BOT, "Comment box", { text: "Hello" });
  assert.deepEqual([gone.success, gone.message], [false, "There's no Comment box on the page to type into. Nothing was typed."]);
  const words = await computer.act(BOT, "Some words", { text: "Hello" });
  assert.deepEqual([words.success, words.message], [false, "Clicking Some words didn't put the cursor in a box you can type in. Nothing was typed."]);
  // Each answer has the page's screenshot, as kept: the file's stand-in keeps each one as "shot" (chromeComputers.mjs).
  assert.deepEqual([gone.screenshot, words.screenshot], ["shot", "shot"]);
});

// D-187: one of the computer's files given to a page, to a file field or through the picker a button opens, as a person
// choosing it would; anything but the computer's /files (its browser profile, say) is refused.
test("a file of the computer's is uploaded to a file field and through a button's picker", { skip: missing || false }, async (context) => {
  await mkdir(folderOf("files/chat/Uploads"), { recursive: true });
  await writeFile(path.join(folderOf("files/chat/Uploads"), "poster.png"), "not really a png");
  await computer.browse(BOT, `${site}/compose?upload`);
  const page = (await (await person()).pages()).find((tab) => tab.url() === `${site}/compose?upload`);
  const chosen = (id) => page.$eval(`#${id}`, (field) => [field.files[0]?.name, field.files[0]?.size]);

  const field = await computer.act(BOT, "Photo field", { file: "/files/chat/Uploads/poster.png" });
  assert.deepEqual([field.success, field.message], [true, "Gave the page poster.png. Look at the page to see that it took it before going on."]);
  assert.deepEqual(await chosen("photo"), ["poster.png", 16]);
  const button = await computer.act(BOT, "Add photo", { file: "/files/chat/Uploads/poster.png" });
  assert.equal(button.success, true, button.message);
  assert.deepEqual(await chosen("hidden"), ["poster.png", 16], "through the picker the button opened");
  // A click has 5 seconds to open the picker (webPage.js attachFile): they pass on the test's clock.
  const clock = moduleClock(context, "packages/computer/src/server/webPage.js");
  const clicked = computer.act(BOT, "Some words", { file: "/files/chat/Uploads/poster.png" });
  assert.deepEqual(await clock.passTimeout(5000), [], "the wait for a picker ended at 5 seconds");
  const words = await clicked;
  context.mock.restoreAll();
  assert.deepEqual([words.success, words.message], [false, "Clicking Some words didn't open a file picker. Nothing was uploaded."]);
  for (const file of ["/profile/Default/Cookies", "/files/chat/../../profile/Default/Cookies", "/etc/passwd"]) {
    const refused = await computer.act(BOT, "Photo field", { file });
    assert.deepEqual([refused.success, refused.message], [false, "Only one of your files (/files/…) can be uploaded. Nothing was uploaded."], file);
  }
  assert.deepEqual(await chosen("photo"), ["poster.png", 16], "the field still holds only the file it was given");
});

// A click that changed nothing is clicked once more (computerManager.js actOnPage), so whether it changed anything must
// see a change that keeps the page's length, as a cart's count going from 1 to 2 does: else a click that worked is
// done twice.
test("a page whose count goes from 1 to 2 is a changed page", { skip: missing || false }, async () => {
  await computer.browse(BOT, `${site}/compose?count`);
  const page = (await (await person()).pages()).find((tab) => tab.url() === `${site}/compose?count`);
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<span id="cart">1</span>'));
  const before = await fingerprint(page);
  assert.equal(await fingerprint(page), before, "an unchanged page is the same");
  await page.evaluate(() => { document.getElementById("cart").textContent = "2"; });
  assert.notEqual(await fingerprint(page), before);
});
