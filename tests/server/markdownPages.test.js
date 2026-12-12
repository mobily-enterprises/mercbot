import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// An older Markdown page (D-40) given to save_page by its .md path is still saved as Markdown (fileTools.js): with the
// title as its heading when it has none, and a page card whose summary is its first line of text. A path outside the
// bot's folders is refused.

// Bot 2's turn in public chat 4 of home 1, its seat there 9.
const SEAT = Object.freeze({ id: "2", workspace_id: "1", user_id: "3", chat_id: "4", chat_bot_id: "9", chat: { id: "4", kind: "public" } });
const PAGE_NOTE =
  "The page card is shown under your message. In your text, name the page as a link, [its title](its path), and say in a sentence or two what's on it.";

async function pageTurn(context) {
  const store = fileStoreIn(await tempFolder(context, "mb-md-page-"));
  const place = store.placeFor({ homeId: "1", chatId: "4", chatKind: "public", botId: "2" });
  await store.prepare(place);
  const run = buildTools(turnDoubles({ approvals: { decide: async () => "allow" }, computer: null, files: { store, apps: { session: () => ({ close() {} }) } }, place, seat: SEAT }));
  const text = async (virtualPath) => readFile((await store.existingFile(place, virtualPath)).real, "utf8");
  return { run, text };
}

test("save_page of a .md path saves a Markdown page headed by its title, with its first line as the card's summary", async (context) => {
  const { run, text } = await pageTurn(context);
  const content = "Line one of the *plan*, with `code`.\n\nLine two.";
  assert.deepEqual(await run.tools.savePage.execute({ title: "Plan", content, path: "/files/chat/Pages/plan.md" }), {
    status: "saved",
    path: "/files/chat/Pages/plan.md",
    note: PAGE_NOTE
  });
  assert.equal(await text("/files/chat/Pages/plan.md"), "# Plan\n\nLine one of the *plan*, with `code`.\n\nLine two.\n");
  await run.finish();
  assert.deepEqual(run.after, [{ kind: "page", role: "bot", body: { path: "/files/chat/Pages/plan.md", title: "Plan", summary: "Line one of the plan, with code." } }]);
});

test("save_page of a Markdown page that starts with its own heading keeps that heading", async (context) => {
  const { run, text } = await pageTurn(context);
  await run.tools.savePage.execute({ title: "Plan", content: "# Our trip\n\nRome in May, three nights.", path: "/files/chat/Pages/trip.md" });
  assert.equal(await text("/files/chat/Pages/trip.md"), "# Our trip\n\nRome in May, three nights.\n");
});

test("save_page of a .md path outside the bot's folders is refused, and no page card is shown", async (context) => {
  const { run } = await pageTurn(context);
  assert.deepEqual(await run.tools.savePage.execute({ title: "Plan", content: "Line one of the plan.\n\nLine two.", path: "/home/plan.md" }), {
    error: "Pages live in /files/chat/Pages, /files/bot or /files/shared."
  });
  await run.finish();
  assert.deepEqual(run.after, []);
});
