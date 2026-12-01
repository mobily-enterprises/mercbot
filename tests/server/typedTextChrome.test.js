import assert from "node:assert/strict";
import test from "node:test";
import { BOT, missing, servers, standInSite } from "../support/chromeComputers.mjs";

// D-187 with a real Chromium: text the bot types goes into the field exactly, every line of it, in a plain box and in a
// rich one (contenteditable, as a social site's composer is); `replace` clears the box first, else it's added at the
// end; and a field that isn't there, or isn't a box, gets nothing typed and says so. Each answer says what the box holds.

const POST = [
  "Bring a coat. The evening gets cold by the river.",
  "https://youtu.be/example",
  "Riverside Shorts: nine short films from five countries, shown outdoors. Ünïcödé, “quotes” and 🎬 too.",
  "",
  "Tickets: https://tickets.example/films/riverside-shorts"
].join("\n");

test("a long text with line breaks is typed exactly into a plain box and a rich one", { skip: missing || false }, async (context) => {
  const site = await standInSite(context);
  const { server, person } = await servers(context);
  const computer = server("first");
  await computer.browse(BOT, `${site}/compose`);
  const own = await person();
  const page = (await own.pages()).find((tab) => tab.url() === `${site}/compose`);

  const plain = await computer.act(BOT, "Plain box", { text: POST });
  assert.equal(plain.success, true, plain.message);
  assert.equal(await page.$eval("textarea", (box) => box.value), POST, "every line, as given");
  assert.equal(plain.field, POST, "the answer says what the box holds");

  const rich = await computer.act(BOT, "Rich box", { text: POST });
  assert.equal(rich.success, true, rich.message);
  assert.equal(await page.$eval("[contenteditable]", (box) => box.innerText.replace(/\n+$/u, "")), POST);

  const added = await computer.act(BOT, "Plain box", { text: "\nSee you there." });
  assert.equal(added.success, true, added.message);
  assert.equal(await page.$eval("textarea", (box) => box.value), `${POST}\nSee you there.`, "added at the end");
  const replaced = await computer.act(BOT, "Plain box", { text: "Only this.", replace: true });
  assert.equal(replaced.success, true);
  assert.equal(await page.$eval("textarea", (box) => box.value), "Only this.", "replace clears it first");
});

test("a field that isn't there, or isn't a box, gets nothing typed and says so", { skip: missing || false }, async (context) => {
  const site = await standInSite(context);
  const { server } = await servers(context);
  const computer = server("first");
  await computer.browse(BOT, `${site}/compose`);
  const gone = await computer.act(BOT, "Comment box", { text: "Hello" });
  assert.deepEqual([gone.success, gone.message], [false, "There's no Comment box on the page to type into. Nothing was typed."]);
  const words = await computer.act(BOT, "Some words", { text: "Hello" });
  assert.deepEqual([words.success, words.message], [false, "Clicking Some words didn't put the cursor in a box you can type in. Nothing was typed."]);
  assert.equal(typeof words.screenshot, "string", "each answer has the page's screenshot");
});
